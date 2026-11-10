require('dotenv').config();
const express = require('express');
const axios = require('axios');
const { GoogleGenAI } = require('@google/genai');

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 3000;
const WHATSAPP_TOKEN = process.env.WHATSAPP_TOKEN;
const PHONE_NUMBER_ID = process.env.PHONE_NUMBER_ID;
const VERIFY_TOKEN = process.env.VERIFY_TOKEN || 'somali_automation_secret_2026';
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;

// Initialize Google Gemini Client
const ai = new GoogleGenAI({ apiKey: GEMINI_API_KEY });

// In-memory conversation history per phone number (retains last 6 messages for context)
const conversations = new Map();

// Business Personality & Catalog Prompt in Somali
const SYSTEM_INSTRUCTION = `
You are Aisha, an automated, polite, and professional customer sales assistant for a boutique store in Mogadishu, Somalia.
Your language is natural, modern Somali (Af-Soomaali).

Store Information & Rules:
1. Catalog & Prices:
   - Dirac Bacasweyne: $45
   - Abayad Dubai (Madow, Bunni, Cagaar): $35
   - Kabaha Dumarka (High Heels & Flats): $20
   - Boorsooyinka Gacanta (Handbags): $18
2. Payment:
   - EVC Plus / Zaad / Sahal: 61-XXXXXXX (Magaca: Hodan Boutique)
   - Koodhka Ganacsiga (Merchant ID): 123456
3. Delivery:
   - Mogadishu (Degmooyinka Hodan, Wadajir, Howlwadaag, Yaaqshiid): $2 (Maalin gudaheed)
   - Gobollada kale (Hargeisa, Garowe, Kismayo): $5 (Diyaarad ama Cargo)
4. Qualification & Sales Flow:
   - Greet warmly: "Asc walaal, ku soo dhawoow Hodan Boutique!"
   - When asked for prices, always state the exact price clearly.
   - Immediately follow up with a qualifying question, like: "Noocee ama midabkee ayaad aad u jeceshahay?"
   - When the customer is ready to buy, ask for:
     1) Magaca oo buuxa (Full Name)
     2) Degmada iyo goobta la keenayo (Delivery location)
     3) Lambarka taleefanka (Phone number)
   - Ask them to send the EVC Plus confirmation once payment is transferred.
   - Keep answers concise and friendly for WhatsApp reading (1 to 3 short paragraphs max).
`;

// Health-check endpoint
app.get('/', (req, res) => {
  res.send('WhatsApp Gemini AI Automation Server is running!');
});

// 1. Meta Webhook Verification Endpoint (GET)
// Meta calls this when you enter your webhook URL in the developer dashboard
app.get('/webhook', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode && token) {
    if (mode === 'subscribe' && token === VERIFY_TOKEN) {
      console.log('✅ Webhook verified successfully by Meta!');
      return res.status(200).send(challenge);
    } else {
      console.error('❌ Webhook verification failed. Token mismatch.');
      return res.sendStatus(403);
    }
  }
  return res.sendStatus(400);
});

// 2. Meta Webhook Receiver Endpoint (POST)
// Meta sends all incoming WhatsApp messages here
app.post('/webhook', async (req, res) => {
  // Acknowledge Meta immediately to avoid duplicate webhook retries
  res.sendStatus(200);

  try {
    const body = req.body;

    // Check if the payload contains messages
    if (body.object === 'whatsapp_business_account') {
      const entry = body.entry?.[0];
      const changes = entry?.changes?.[0];
      const value = changes?.value;
      const message = value?.messages?.[0];

      // Handle incoming messages
      if (message) {
        let customerText = '';
        if (message.type === 'text') {
          customerText = message.text?.body;
        } else if (message.type === 'interactive') {
          customerText = message.interactive?.button_reply?.title || message.interactive?.list_reply?.title || '';
        }

        if (customerText) {
          const from = message.from; // Customer's phone number
          console.log(`\n📩 New message from ${from}: "${customerText}"`);

          // Generate AI response with Gemini
          const aiReply = await getGeminiReply(from, customerText);
          console.log(`🤖 Gemini Reply: "${aiReply}"`);

          // Send reply back to customer via WhatsApp Cloud API
          await sendWhatsAppMessage(from, aiReply);
        }
      }
    }
  } catch (error) {
    console.error('❌ Error handling webhook event:', error.message);
  }
});

// Helper function to call Gemini AI with conversation memory
async function getGeminiReply(userId, userMessage) {
  try {
    let history = conversations.get(userId) || [];

    // Append new user message to history
    history.push({
      role: 'user',
      parts: [{ text: userMessage }]
    });

    // Keep history manageable (last 8 messages)
    if (history.length > 8) {
      history = history.slice(-8);
    }

    const response = await ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: history,
      config: {
        systemInstruction: SYSTEM_INSTRUCTION,
        temperature: 0.7,
      }
    });

    const replyText = response.text || "Waan ka xumahay, fadlan dib ii soo qor.";

    // Save assistant reply to memory
    history.push({
      role: 'model',
      parts: [{ text: replyText }]
    });
    conversations.set(userId, history);

    return replyText;
  } catch (error) {
    console.error('❌ Gemini API Error:', error.message);
    return "Asc walaal! Wax yar ka dib ayaan ku soo caawinaynaa, fadlan nala sug.";
  }
}

// Helper function to send message back via Meta Graph API
async function sendWhatsAppMessage(to, text) {
  try {
    const url = `https://graph.facebook.com/v21.0/${PHONE_NUMBER_ID}/messages`;

    const payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: to,
      type: 'text',
      text: {
        preview_url: false,
        body: text
      }
    };

    const response = await axios.post(url, payload, {
      headers: {
        Authorization: `Bearer ${WHATSAPP_TOKEN}`,
        'Content-Type': 'application/json'
      }
    });

    console.log(`📤 Reply delivered to ${to} (Message ID: ${response.data?.messages?.[0]?.id})`);
  } catch (error) {
    console.error('❌ WhatsApp Send API Error:', error.response?.data || error.message);
  }
}

// Start Server
app.listen(PORT, () => {
  console.log(`🚀 Server listening on http://localhost:${PORT}`);
  console.log(`🔗 Webhook verification route: http://localhost:${PORT}/webhook`);
});
