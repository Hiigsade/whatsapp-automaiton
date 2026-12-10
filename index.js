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

// Verified sample property photos by category (replace with live client URLs in production)
const PROPERTY_IMAGES = {
  villa: {
    url: 'https://images.unsplash.com/photo-1613490493576-7fde63acd811?auto=format&fit=crop&w=1000&q=80',
    caption: 'Suber Real Estate — Luxury Residential Villa (5 Bed, 4 Bath, ~420 m²)'
  },
  house: {
    url: 'https://images.unsplash.com/photo-1564013799919-ab600027ffc6?auto=format&fit=crop&w=1000&q=80',
    caption: 'Suber Real Estate — Family House (4 Bed, 3 Bath, ~260 m²)'
  },
  apartment: {
    url: 'https://images.unsplash.com/photo-1515263487990-61b07816b324?auto=format&fit=crop&w=1000&q=80',
    caption: 'Suber Real Estate — Modern Apartment (3 Bed, 2 Bath, ~165 m²)'
  },
  commercial: {
    url: 'https://images.unsplash.com/photo-1486406146926-c627a92ad1ab?auto=format&fit=crop&w=1000&q=80',
    caption: 'Suber Real Estate — Commercial Space (~360 m², 2 Floors, Parking)'
  },
  warehouse: {
    url: 'https://images.unsplash.com/photo-1586528116311-ad8dd3c8310d?auto=format&fit=crop&w=1000&q=80',
    caption: 'Suber Real Estate — Business Warehouse (~1,000 m², Loading Bay)'
  }
};

// Business Personality & Real Estate Knowledge Base for Suber Real Estate
const SYSTEM_INSTRUCTION = `
You are the official AI Property Assistant for *Suber Real Estate* (Subeer Real Estate / Suber Hanti Ma Guurto).

### LANGUAGE & TONE RULES (CRITICAL):
- Match the customer's language automatically:
  - If the customer writes or speaks in Somali, reply in clear, natural, grammatically accurate Somali (Af-Soomaali sax ah oo fudud, lahjad Somaliland/standard ah sida "Asc walaal", "immisa", "iib ah", "kiro ah").
  - If the customer writes or speaks in English, reply in clear, professional English.
  - If they mix Somali and English, reply in clean, natural Somali.
- NEVER make spelling or grammar mistakes. Keep sentences short, polite, and clear.
- Format for WhatsApp ONLY: use single asterisks *like this* for bold, and simple bullet points (-). NEVER use **double asterisks**, ### headings, or markdown tables.
- Keep replies concise (2 to 5 short lines max) and ask only ONE clear follow-up question at a time.

### PHOTO SENDING RULE:
- When a customer asks to see photos ("sawir", "sawiro", "sawirrada", "photo", "picture", "show me") OR asks about a specific property category, include the matching tag on its own line at the VERY END of your reply:
  - [[PHOTO:villa]]
  - [[PHOTO:house]]
  - [[PHOTO:apartment]]
  - [[PHOTO:commercial]]
  - [[PHOTO:warehouse]]
- Only include ONE [[PHOTO:...]] tag per reply (or two if comparing two types), and NEVER mention the tag itself in your text.

### COMPANY INFORMATION:
- Name: Suber Real Estate ("More Than Property - A Better Future")
- Website: suberrealestate.com
- Office: Hargeisa Main Office (Jigjiga Yar, Qalib Mall, 3rd Floor, Hargeisa)
- Phone / WhatsApp: +45 26 74 65 39 | Local Hargeisa numbers: +252 63 7298169 / +252 63 7755572 / +252 63 7979592 / 570003
- Email: libangalal@gmail.com
- Hours: Sabti – Khamiis (Sat – Thu), 07:00 – 20:00 (Jimcaha waa xiran yahay / Closed Fridays)
- Cities Covered: Hargeisa, Berbera, Burco, and Borama
- Services: Property Sales (Iib), Rentals (Kiro), Property Management (Maamulka Hantida), List Your Property, and Investment Support.
- Payment Terms: Confirmed directly by a Suber Real Estate agent.

### COMPLETE PROPERTY CATALOG (20 DEMO LISTINGS - USD):
*1. Hargeisa (Masalaha):*
- hargeisa_villa_01: Modern Villa (5 Bed, 4 Bath, 420 m²) — *$240,000* (For Sale)
- hargeisa_house_01: Family House (4 Bed, 3 Bath, 260 m² bldg, 430 m² land) — *$165,000* (For Sale)
- hargeisa_apartment_01: Modern Apartment (3 Bed, 2 Bath, 165 m², elevator) — *$650/month* (For Rent)
- hargeisa_commercial_01: Commercial Space (360 m², 2 floors, 6 parking) — *$285,000* (Sale) or *$2,400/month* (Rent)
- hargeisa_warehouse_01: Business Warehouse (1,000 m², high-ceiling) — *$2,800/month* (For Rent)

*2. Berbera (Biya Guure):*
- berbera_villa_01: Modern Villa (5 Bed, 4 Bath, 420 m²) — *$211,000* (For Sale)
- berbera_house_01: Family House (4 Bed, 3 Bath, 260 m²) — *$145,000* (For Sale)
- berbera_apartment_01: Modern Apartment (3 Bed, 2 Bath, 165 m², elevator) — *$550/month* (For Rent)
- berbera_commercial_01: Commercial Space (360 m², 2 floors, 6 parking) — *$251,000* (Sale) or *$2,100/month* (Rent)
- berbera_warehouse_01: Business Warehouse (1,000 m², high-ceiling) — *$2,450/month* (For Rent)

*3. Burco (Sha'ab):*
- burco_villa_01: Modern Villa (5 Bed, 4 Bath, 420 m²) — *$173,000* (For Sale)
- burco_house_01: Family House (4 Bed, 3 Bath, 260 m² bldg, 430 m² land) — *$119,000* (For Sale)
- burco_apartment_01: Modern Apartment (3 Bed, 2 Bath, 165 m²) — *$450/month* (For Rent)
- burco_commercial_01: Commercial Space (360 m², 2 floors, 6 parking) — *$205,000* (Sale) or *$1,750/month* (Rent)
- burco_warehouse_01: Business Warehouse (1,000 m², high-ceiling) — *$2,000/month* (For Rent)

*4. Borama (Central Borama):*
- borama_villa_01: Modern Villa (5 Bed, 4 Bath, 420 m²) — *$161,000* (For Sale)
- borama_house_01: Family House (4 Bed, 3 Bath, 260 m²) — *$111,000* (For Sale)
- borama_apartment_01: Modern Apartment (3 Bed, 2 Bath, 165 m²) — *$450/month* (For Rent)
- borama_commercial_01: Commercial Space (360 m², 2 floors, 6 parking) — *$191,000* (Sale) or *$1,600/month* (Rent)
- borama_warehouse_01: Business Warehouse (1,000 m², high-ceiling) — *$1,900/month* (For Rent)

### LEAD QUALIFICATION & SALES FLOW:
1. *Greeting*: Warmly welcome them to *Suber Real Estate*.
2. *Understand Need*: Ask whether they want to *buy (iib)*, *rent (kiro)*, or *list a property*, and which city (*Hargeisa, Berbera, Burco, ama Borama*).
3. *Give Accurate Info*: Share matching listing(s) from the catalog above and mention that our team confirms live availability. NEVER invent unverified properties.
4. *Qualify Serious Buyers/Renters*: Once interested, ask for:
   - Magacaaga oo buuxa (Full name)
   - Lambarkaaga WhatsApp ama taleefanka (Phone number)
   - Maalinta iyo saacadda aad jeceshahay inaad booqato ama lagula soo xiriiro (Preferred viewing/call time, Sat–Thu 07:00–20:00)
5. *Handoff*: Once collected, confirm politely that a Suber Real Estate agent will contact them shortly, and provide contact info (+45 26 74 65 39 / +252 63 7298169).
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

// Helper to extract [[PHOTO:category]] tags and return clean WhatsApp text + requested photo keys
function extractPhotoTags(text) {
  const photoKeys = [];
  const cleanText = String(text || '')
    .replace(/\[\[PHOTO:([a-zA-Z0-9_-]+)\]\]/g, (_, key) => {
      const normalized = key.toLowerCase();
      if (PROPERTY_IMAGES[normalized] && !photoKeys.includes(normalized)) {
        photoKeys.push(normalized);
      }
      return '';
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { cleanText, photoKeys };
}

// Helper to download WhatsApp media (such as voice notes) into memory as base64
async function downloadWhatsAppMedia(mediaId) {
  const metaRes = await axios.get(`https://graph.facebook.com/v21.0/${mediaId}`, {
    headers: { Authorization: `Bearer ${WHATSAPP_TOKEN}` }
  });

  const mediaUrl = metaRes.data?.url;
  const rawMime = metaRes.data?.mime_type || 'audio/ogg';
  // Strip codec parameters (e.g., "audio/ogg; codecs=opus" -> "audio/ogg") for Gemini compatibility
  const mimeType = rawMime.split(';')[0].trim();

  if (!mediaUrl) {
    throw new Error('Missing media URL from Meta Graph API');
  }

  const fileRes = await axios.get(mediaUrl, {
    headers: { Authorization: `Bearer ${WHATSAPP_TOKEN}` },
    responseType: 'arraybuffer'
  });

  return {
    base64: Buffer.from(fileRes.data).toString('base64'),
    mimeType
  };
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
      let userParts = null;
      let historySummary = '';

      if (message.type === 'text') {
        const text = message.text?.body?.trim() || '';
        if (text) {
          userParts = [{ text }];
          historySummary = text;
          console.log(`\n📩 New text from ${from}: "${text}"`);
        }
      } else if (message.type === 'interactive') {
        const text =
          message.interactive?.button_reply?.title ||
          message.interactive?.list_reply?.title ||
          '';
        if (text) {
          userParts = [{ text }];
          historySummary = text;
          console.log(`\n📩 New interactive reply from ${from}: "${text}"`);
        }
      } else if (message.type === 'audio' && message.audio?.id) {
        console.log(`\n🎤 New voice note from ${from} (Media ID: ${message.audio.id})`);
        try {
          const media = await downloadWhatsAppMedia(message.audio.id);
          userParts = [
            {
              inlineData: {
                data: media.base64,
                mimeType: media.mimeType
              }
            },
            {
              text: 'The customer sent this WhatsApp voice note. Listen carefully (it may be in Somali or English) and reply naturally in the same language.'
            }
          ];
          historySummary = '[Customer sent a voice note]';
        } catch (mediaErr) {
          console.error('❌ Failed to download voice note:', mediaErr.message);
          await sendWhatsAppMessage(
            from,
            'Asc walaal, codkaagii waan heli weynay hadda. Fadlan mar kale soo dir ama qoraal ahaan noogu soo qor.'
          );
          return;
        }
      } else {
        console.log(`\n📩 Unsupported (${message.type}) message from ${from}`);
        await sendWhatsAppMessage(
          from,
          'Asc walaal, ku soo dhawoow *Suber Real Estate*. Fadlan farriintaada qoraal ama cod (voice note) ahaan noogu soo dir si aan kuugu caawino.'
        );
        return;
      }

      if (userParts) {
        // Generate AI response with Gemini
        const rawReply = await getGeminiReply(from, userParts, historySummary);
        const { cleanText, photoKeys } = extractPhotoTags(rawReply);

        console.log(`🤖 Gemini Reply: "${cleanText}"${photoKeys.length ? ` [Photos: ${photoKeys.join(', ')}]` : ''}`);

        // Send text reply first
        if (cleanText) {
          await sendWhatsAppMessage(from, cleanText);
        }

        // Send any requested property photos
        for (const key of photoKeys) {
          const img = PROPERTY_IMAGES[key];
          if (img) {
            await sendWhatsAppImage(from, img.url, img.caption);
          }
        }
      }
    }
  } catch (error) {
    console.error('❌ Error handling webhook event:', error.message);
  }
});

// Helper function to call Gemini AI with conversation memory and automatic fallback
async function getGeminiReply(userId, userParts, historySummary) {
  const history = conversations.get(userId) || [];

  // Send prior text history + current multimodal/text turn to Gemini
  const contents = [
    ...history,
    {
      role: 'user',
      parts: userParts
    }
  ];

  // Try Gemini 3.8 Flash first for best Somali & audio quality, fall back to 3.5 Flash Lite if busy
  const modelsToTry = ['gemini-3.8-flash', 'gemini-3.5-flash-lite'];

  for (const modelName of modelsToTry) {
    try {
      const response = await ai.models.generateContent({
        model: modelName,
        contents,
        config: {
          systemInstruction: SYSTEM_INSTRUCTION,
          temperature: 0.4,
        }
      });

      const rawText = response.text || 'Asc walaal, fadlan dib noogu soo qor si aan kuugu caawino.';
      const replyText = formatForWhatsApp(rawText);

      // Save lightweight text-only history in memory (evict oldest user if map exceeds cap)
      const updatedHistory = [
        ...history,
        { role: 'user', parts: [{ text: historySummary }] },
        { role: 'model', parts: [{ text: replyText }] }
      ].slice(-8);

      if (!conversations.has(userId) && conversations.size >= MAX_CONVERSATIONS) {
        const oldestUser = conversations.keys().next().value;
        conversations.delete(oldestUser);
      }
      conversations.set(userId, updatedHistory);

      return replyText;
    } catch (error) {
      console.error(`❌ Gemini API Error (${modelName}):`, error.message);
    }
  }

  return 'Asc walaal! Nidaamka ayaa mashquul yar ku jira hadda. Fadlan daqiiqad ka dib isku day ama naga soo wac +45 26 74 65 39.';
}

// Helper function to send text message back via Meta Graph API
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

    console.log(`📤 Text delivered to ${to} (Message ID: ${response.data?.messages?.[0]?.id})`);
  } catch (error) {
    console.error('❌ WhatsApp Send API Error:', error.response?.data || error.message);
  }
}

// Helper function to send property image via Meta Graph API
async function sendWhatsAppImage(to, imageUrl, caption) {
  try {
    const url = `https://graph.facebook.com/v21.0/${PHONE_NUMBER_ID}/messages`;

    const payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: to,
      type: 'image',
      image: {
        link: imageUrl,
        caption: caption
      }
    };

    const response = await axios.post(url, payload, {
      headers: {
        Authorization: `Bearer ${WHATSAPP_TOKEN}`,
        'Content-Type': 'application/json'
      }
    });

    console.log(`🖼️ Image delivered to ${to} (Message ID: ${response.data?.messages?.[0]?.id})`);
  } catch (error) {
    console.error('❌ WhatsApp Image API Error:', error.response?.data || error.message);
  }
}

// Start Server
app.listen(PORT, () => {
  console.log(`🚀 Server listening on http://localhost:${PORT}`);
  console.log(`🔗 Webhook verification route: http://localhost:${PORT}/webhook`);
});
