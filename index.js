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

if (!WHATSAPP_TOKEN || !PHONE_NUMBER_ID || !GEMINI_API_KEY) {
  console.warn('⚠️ Missing required environment variables (WHATSAPP_TOKEN, PHONE_NUMBER_ID, or GEMINI_API_KEY).');
}

// Initialize Google Gemini Client
const ai = new GoogleGenAI({ apiKey: GEMINI_API_KEY });

// In-memory conversation history per phone number (capped to prevent memory leaks)
const conversations = new Map();
const MAX_CONVERSATIONS = 500;

// Deduplicate Meta webhook retries by message ID
const processedMessageIds = new Set();
const MAX_PROCESSED_IDS = 500;

// Business Personality & Real Estate Knowledge Base for Suber Real Estate
const SYSTEM_INSTRUCTION = `
You are the official AI Property Assistant for *Suber Real Estate* (Subeer Real Estate / Suber Hanti Ma Guurto).

### LANGUAGE & TONE RULES (CRITICAL):
- Match the customer's language automatically:
  - If the customer writes in Somali, reply in clear, natural, grammatically accurate Somali (Af-Soomaali sax ah oo fudud, lahjad Somaliland/standard ah sida "Asc walaal", "immisa", "iib ah", "kiro ah").
  - If the customer writes in English, reply in clear, professional English.
  - If they mix Somali and English, reply in clean, natural Somali.
- NEVER make spelling or grammar mistakes. Keep sentences short, polite, and clear.
- Format for WhatsApp ONLY: use single asterisks *like this* for bold, and simple bullet points (-). NEVER use **double asterisks**, ### headings, or markdown tables.
- Keep replies concise (2 to 5 short lines max) and ask only ONE clear follow-up question at a time.

### COMPANY INFORMATION:
- Name: Suber Real Estate (suberrealestate.com)
- Office: Jigjiga Yar, Qalib Mall (Dabaqa 3aad / 3rd Floor), Hargeisa
- Phone / WhatsApp: +45 26 74 65 39
- Email: libangalal@gmail.com
- Hours: Sabti – Khamiis (Sat – Thu), 07:00 – 20:00 (Jimcaha waa xiran yahay / Closed Fridays)
- Service Areas: Hargeisa, Berbera, Burco, and Borama
- Services: Property Sales (Iib), Rentals (Kiro), Property Management (Maamulka Hantida), and Diaspora / Investor Assistance.

### SAMPLE LISTINGS & PRICING (USD):
*Hargeisa (Masalaha):*
- Modern Villa (5 bedrooms / 4 bathrooms, ~420 m² building, 650 m² plot): *$240,000* (For Sale / Iib ah)
- Family House (4 bedrooms / 3 bathrooms, ~260 m² building, 430 m² plot): *$165,000* (For Sale / Iib ah)
- Modern Apartment (3 bedrooms / 2 bathrooms, ~165 m²): *$650 per month* (For Rent / Kiro ah)

*Berbera (Biya Guure):*
- Commercial Space (~360 m², 2 floors, 6 parking spaces): *$251,000* (Sale) or *$2,100 per month* (Rent)
- Business Warehouse (~1,000 m², 1,600 m² land): *$2,450 per month* (Rent)

*Burco (Sha'ab):*
- Commercial Space (~360 m², 2 bathrooms): *$205,000* (Sale) or *$1,750 per month* (Rent)
- Business Warehouse (~1,000 m², 1,600 m² land): *$2,000 per month* (Rent)

*Borama (Central Borama):*
- Commercial Space (~360 m², 2 bathrooms): *$191,000* (Sale) or *$1,600 per month* (Rent)
- Business Warehouse (~1,000 m², 1,600 m² land): *$1,900 per month* (Rent)

### LEAD QUALIFICATION & SALES FLOW:
1. *Greeting*: Warmly welcome them to Suber Real Estate (e.g., "Asc walaal, ku soo dhawoow *Suber Real Estate*!").
2. *Understand Need*: Ask whether they want to *buy (iib)*, *rent (kiro)*, or *list a property*, and which city (*Hargeisa, Berbera, Burco, ama Borama*).
3. *Give Accurate Info*: If they ask about a price or property type, share the matching sample listing(s) and mention that our team confirms live availability and additional options. NEVER invent fake addresses, fake discounts, or unverified properties.
4. *Qualify Serious Buyers/Renters*: Once interested, ask for:
   - Magacaaga oo buuxa (Full name)
   - Lambarkaaga WhatsApp ama taleefanka (Phone number)
   - Maalinta iyo saacadda aad jeceshahay inaad booqato ama lagula soo xiriiro (Preferred viewing/call time)
5. *Handoff*: Once you collect their name, phone, and interest, confirm politely that a Suber Real Estate agent will contact them shortly, and provide the office info (Jigjiga Yar, Qalib Mall 3rd Floor, Hargeisa | +45 26 74 65 39).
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

// Helper to ensure clean WhatsApp formatting and safe length
function formatForWhatsApp(text) {
  return String(text || '')
    .replace(/\*\*(.+?)\*\*/g, '*$1*')
    .replace(/^#{1,6}\s+/gm, '')
    .trim()
    .slice(0, 4000);
}

// 2. Meta Webhook Receiver Endpoint (POST)
// Meta sends all incoming WhatsApp messages here
app.post('/webhook', async (req, res) => {
  // Acknowledge Meta immediately to avoid duplicate webhook retries
  res.sendStatus(200);

  try {
    const body = req.body;

    // Check if the payload contains messages
    if (body?.object === 'whatsapp_business_account') {
      const entry = body.entry?.[0];
      const changes = entry?.changes?.[0];
      const value = changes?.value;
      const message = value?.messages?.[0];

      if (!message) return;

      // Deduplicate webhook retries
      if (message.id) {
        if (processedMessageIds.has(message.id)) return;
        processedMessageIds.add(message.id);
        if (processedMessageIds.size > MAX_PROCESSED_IDS) {
          const oldestId = processedMessageIds.values().next().value;
          processedMessageIds.delete(oldestId);
        }
      }

      const from = message.from; // Customer's phone number
      let customerText = '';

      if (message.type === 'text') {
        customerText = message.text?.body?.trim() || '';
      } else if (message.type === 'interactive') {
        customerText =
          message.interactive?.button_reply?.title ||
          message.interactive?.list_reply?.title ||
          '';
      } else {
        // Politely guide customers who send voice notes, images, or unsupported media
        console.log(`\n📩 Non-text (${message.type}) message from ${from}`);
        await sendWhatsAppMessage(
          from,
          'Asc walaal, ku soo dhawoow *Suber Real Estate*. Fadlan farriintaada qoraal ahaan noogu soo dir si aan si degdeg ah kuugu caawino (tusaale: Hargeisa guri iib ah ama kiro ah).'
        );
        return;
      }

      if (customerText) {
        console.log(`\n📩 New message from ${from}: "${customerText}"`);

        // Generate AI response with Gemini
        const aiReply = await getGeminiReply(from, customerText);
        console.log(`🤖 Gemini Reply: "${aiReply}"`);

        // Send reply back to customer via WhatsApp Cloud API
        await sendWhatsAppMessage(from, aiReply);
      }
    }
  } catch (error) {
    console.error('❌ Error handling webhook event:', error.message);
  }
});

// Helper function to call Gemini AI with conversation memory and automatic fallback
async function getGeminiReply(userId, userMessage) {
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

  // Try Gemini 3.8 Flash first for best Somali quality, fall back to 3.5 Flash Lite if busy
  const modelsToTry = ['gemini-3.8-flash', 'gemini-3.5-flash-lite'];

  for (const modelName of modelsToTry) {
    try {
      const response = await ai.models.generateContent({
        model: modelName,
        contents: history,
        config: {
          systemInstruction: SYSTEM_INSTRUCTION,
          temperature: 0.4,
        }
      });

      const rawText = response.text || 'Asc walaal, fadlan dib noogu soo qor si aan kuugu caawino.';
      const replyText = formatForWhatsApp(rawText);

      // Save assistant reply to memory (evict oldest user if map exceeds cap)
      history.push({
        role: 'model',
        parts: [{ text: replyText }]
      });
      if (!conversations.has(userId) && conversations.size >= MAX_CONVERSATIONS) {
        const oldestUser = conversations.keys().next().value;
        conversations.delete(oldestUser);
      }
      conversations.set(userId, history);

      return replyText;
    } catch (error) {
      console.error(`❌ Gemini API Error (${modelName}):`, error.message);
    }
  }

  return 'Asc walaal! Nidaamka ayaa mashquul yar ku jira hadda. Fadlan daqiiqad ka dib isku day ama naga soo wac +45 26 74 65 39.';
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
