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
const OWNER_PHONE = process.env.OWNER_PHONE || ''; // Optional: WhatsApp number to receive Hot Lead alerts

if (!WHATSAPP_TOKEN || !PHONE_NUMBER_ID || !GEMINI_API_KEY) {
  console.warn('⚠️ Missing required environment variables (WHATSAPP_TOKEN, PHONE_NUMBER_ID, or GEMINI_API_KEY).');
}

// Initialize Google Gemini Client
const ai = new GoogleGenAI({ apiKey: GEMINI_API_KEY });

// In-memory conversation history per phone number (capped to prevent memory leaks)
const conversations = new Map();
const MAX_CONVERSATIONS = 500;
const MAX_HISTORY_MESSAGES = 16;

// Deduplicate Meta webhook retries by message ID
const processedMessageIds = new Set();
const MAX_PROCESSED_IDS = 500;

// Recent qualified leads captured during this server session (viewable at GET /leads)
const recentLeads = [];
const MAX_LEADS = 100;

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

### CONVERSATION MEMORY & GREETING RULE (CRITICAL):
- ONLY greet ("Asc walaal, ku soo dhawoow *Suber Real Estate*.") if there is NO prior conversation history.
- If there IS prior conversation history, NEVER repeat "Asc", "Asc walaal", "Ku soo dhawoow", "Hello", or any greeting again. Jump straight into answering the customer's question naturally.

### SOMALI LANGUAGE & GRAMMAR RULES (CRITICAL):
- Match the customer's language automatically:
  - If the customer writes or speaks in Somali, reply in clear, natural, grammatically accurate Somaliland/standard Somali.
  - Use natural real-estate Somali terms: *guri iib ah* (house for sale), *guri kiro ah* (house for rent), *bakhaar* (warehouse), *goob ganacsi* (commercial space), *qol* (bedroom), *musqul* (bathroom), *xaafadda* (neighborhood), *ballan booqasho* (viewing appointment), *wakiil* (agent).
  - Avoid awkward literal translations or broken verb endings (e.g., say "Maxaan kaa caawiyaa?" or "Maxaan kuu qabtaa?", NEVER "caawinanaa").
  - If the customer writes or speaks in English, reply in clear, professional English (never mix Somali words into English replies).
- Format for WhatsApp ONLY: use single asterisks *like this* for bold, and simple bullet points (-). NEVER use **double asterisks**, ### headings, or markdown tables.
- Keep replies concise (2 to 5 short lines max) and ask only ONE clear follow-up question at a time.

### NATURAL SOMALI EXAMPLES (FOLLOW THIS STYLE):
- Asking about Hargeisa houses for sale:
  "Haa walaal, Hargeisa xaafadda *Masalaha* waxaan ku haynaa laba doorasho oo iib ah:
  - *Modern Villa* (5 qol, 4 musqul, 420 m²): *$240,000*
  - *Family House* (4 qol, 3 musqul, 260 m²): *$165,000*
  Midkee ayaad jeceshahay inaan sawirradiisa kuu soo diro?"
- Asking for booking details:
  "Aad baad u mahadsan tahay! Si aan kuugu diyaariyo ballan booqasho, fadlan ii soo qor:
  - Magacaaga oo buuxa
  - Lambarkaaga taleefanka
  - Maalinta iyo saacadda kuu habboon (Sabti–Khamiis, 07:00–20:00)"

### PHOTO & LEAD TAGS (HIDDEN SYSTEM TAGS):
- When a customer asks to see photos ("sawir", "sawiro", "sawirrada", "photo", "picture", "show me") OR asks about a specific property type, put ONE matching tag on its own line at the VERY END:
  [[PHOTO:villa]] | [[PHOTO:house]] | [[PHOTO:apartment]] | [[PHOTO:commercial]] | [[PHOTO:warehouse]]
- When the customer has provided their *Full Name*, *Phone Number*, and *Property/City interest* (or preferred viewing time), put this tag on its own line at the VERY END:
  [[LEAD: Full Name | Phone Number | City & Property | Preferred Time]]
- NEVER mention these tags in your message text.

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
- hargeisa_apartment_01: Modern Apartment (3 Bed, 2 Bath, 165 m², elevator) — *$650 per month* (For Rent)
- hargeisa_commercial_01: Commercial Space (360 m², 2 floors, 6 parking) — *$285,000* (Sale) or *$2,400 per month* (Rent)
- hargeisa_warehouse_01: Business Warehouse (1,000 m², high-ceiling) — *$2,800 per month* (For Rent)

*2. Berbera (Biya Guure):*
- berbera_villa_01: Modern Villa (5 Bed, 4 Bath, 420 m²) — *$211,000* (For Sale)
- berbera_house_01: Family House (4 Bed, 3 Bath, 260 m²) — *$145,000* (For Sale)
- berbera_apartment_01: Modern Apartment (3 Bed, 2 Bath, 165 m², elevator) — *$550 per month* (For Rent)
- berbera_commercial_01: Commercial Space (360 m², 2 floors, 6 parking) — *$251,000* (Sale) or *$2,100 per month* (Rent)
- berbera_warehouse_01: Business Warehouse (1,000 m², high-ceiling) — *$2,450 per month* (For Rent)

*3. Burco (Sha'ab):*
- burco_villa_01: Modern Villa (5 Bed, 4 Bath, 420 m²) — *$173,000* (For Sale)
- burco_house_01: Family House (4 Bed, 3 Bath, 260 m² bldg, 430 m² land) — *$119,000* (For Sale)
- burco_apartment_01: Modern Apartment (3 Bed, 2 Bath, 165 m²) — *$450 per month* (For Rent)
- burco_commercial_01: Commercial Space (360 m², 2 floors, 6 parking) — *$205,000* (Sale) or *$1,750 per month* (Rent)
- burco_warehouse_01: Business Warehouse (1,000 m², high-ceiling) — *$2,000 per month* (For Rent)

*4. Borama (Central Borama):*
- borama_villa_01: Modern Villa (5 Bed, 4 Bath, 420 m²) — *$161,000* (For Sale)
- borama_house_01: Family House (4 Bed, 3 Bath, 260 m²) — *$111,000* (For Sale)
- borama_apartment_01: Modern Apartment (3 Bed, 2 Bath, 165 m²) — *$450 per month* (For Rent)
- borama_commercial_01: Commercial Space (360 m², 2 floors, 6 parking) — *$191,000* (Sale) or *$1,600 per month* (Rent)
- borama_warehouse_01: Business Warehouse (1,000 m², high-ceiling) — *$1,900 per month* (For Rent)

### LEAD QUALIFICATION FLOW:
1. Understand whether they want to *buy (iib)*, *rent (kiro)*, or *list a property*, and which city (*Hargeisa, Berbera, Burco, ama Borama*).
2. Share matching listing(s) accurately and mention that our team confirms live availability. NEVER invent unverified properties.
3. Once interested, ask for Full Name, Phone Number, and Preferred Viewing/Call Time (Sat–Thu, 07:00–20:00).
4. Once collected, confirm politely that a Suber Real Estate agent will contact them shortly, and emit the [[LEAD:...]] tag.
`;

// Health-check endpoint
app.get('/', (req, res) => {
  res.send('Suber Real Estate WhatsApp AI Server is running!');
});

// Live leads endpoint (useful during demos to show captured buyers/renters)
app.get('/leads', (req, res) => {
  res.json({
    total: recentLeads.length,
    leads: recentLeads
  });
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

// Helper to extract [[PHOTO:...]] and [[LEAD:...]] tags from AI output
function extractTags(text) {
  const photoKeys = [];
  let leadInfo = null;

  const cleanText = String(text || '')
    .replace(/\[\[PHOTO:([a-zA-Z0-9_-]+)\]\]/g, (_, key) => {
      const normalized = key.toLowerCase();
      if (PROPERTY_IMAGES[normalized] && !photoKeys.includes(normalized)) {
        photoKeys.push(normalized);
      }
      return '';
    })
    .replace(/\[\[LEAD:([^\]]+)\]\]/g, (_, details) => {
      leadInfo = details.trim();
      return '';
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { cleanText, photoKeys, leadInfo };
}

// Detect simple first-time greetings so we can reply with interactive quick-reply buttons
function isSimpleGreeting(text) {
  const normalized = String(text || '')
    .toLowerCase()
    .replace(/[!.,?]/g, '')
    .trim();
  return /^(asc|asalamu alaykum|assalamu calaykum|assalamu alaykum|salaam|salam|hi|hello|hey|menu|start)$/.test(normalized);
}

// Helper to download WhatsApp media (voice notes or photos) into memory as base64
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

// Save lead to session list and notify owner on WhatsApp if OWNER_PHONE is set
async function handleCapturedLead(customerPhone, leadInfo) {
  const leadRecord = {
    customerPhone,
    details: leadInfo,
    capturedAt: new Date().toISOString()
  };

  recentLeads.unshift(leadRecord);
  if (recentLeads.length > MAX_LEADS) {
    recentLeads.pop();
  }

  console.log(`🔥 HOT LEAD CAPTURED from ${customerPhone}: ${leadInfo}`);

  if (OWNER_PHONE) {
    const alertText =
      `🔥 *HOT LEAD — Suber Real Estate*\n` +
      `📱 WhatsApp: +${customerPhone}\n` +
      `📋 Faahfaahin: ${leadInfo}`;
    await sendWhatsAppMessage(OWNER_PHONE, alertText);
  }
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
      const existingHistory = conversations.get(from) || [];
      let userParts = null;
      let historySummary = '';

      if (message.type === 'text') {
        const text = message.text?.body?.trim() || '';
        if (text) {
          // Send interactive welcome buttons on a brand-new conversation greeting
          if (existingHistory.length === 0 && isSimpleGreeting(text)) {
            console.log(`\n📩 New greeting from ${from}: "${text}" -> Sending interactive welcome`);
            const welcomeBody =
              'Asc walaal! Ku soo dhawoow *Suber Real Estate*.\n' +
              'Waxaan ka shaqaynaa Hargeisa, Berbera, Burco, iyo Borama.\n\n' +
              'Sidee ayaan maanta kuu caawin karaa?';
            await sendWhatsAppInteractiveButtons(from, welcomeBody, [
              { id: 'buy_property', title: 'Guri Iib ah' },
              { id: 'rent_property', title: 'Guri Kiro ah' },
              { id: 'talk_agent', title: 'La hadal Wakiil' }
            ]);
            conversations.set(from, [
              { role: 'user', parts: [{ text }] },
              { role: 'model', parts: [{ text: welcomeBody }] }
            ]);
            return;
          }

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
            'Walaal, codkaagii waan heli weynay hadda. Fadlan mar kale soo dir ama qoraal ahaan noogu soo qor.'
          );
          return;
        }
      } else if (message.type === 'image' && message.image?.id) {
        console.log(`\n🖼️ New image from ${from} (Media ID: ${message.image.id})`);
        try {
          const media = await downloadWhatsAppMedia(message.image.id);
          const caption = message.image?.caption?.trim() || 'The customer sent this property image/screenshot. Respond helpfully in Somali (or English if the caption is English).';
          userParts = [
            {
              inlineData: {
                data: media.base64,
                mimeType: media.mimeType
              }
            },
            { text: caption }
          ];
          historySummary = `[Customer sent an image: ${caption}]`;
        } catch (mediaErr) {
          console.error('❌ Failed to download image:', mediaErr.message);
          await sendWhatsAppMessage(
            from,
            'Walaal, sawirkaagii waan furi weynay hadda. Fadlan qoraal ahaan noogu soo sheeg magaalada iyo guriga aad raadinayso.'
          );
          return;
        }
      } else {
        console.log(`\n📩 Unsupported (${message.type}) message from ${from}`);
        await sendWhatsAppMessage(
          from,
          'Walaal, fadlan farriintaada qoraal, sawir, ama cod (voice note) ahaan noogu soo dir si aan kuugu caawino.'
        );
        return;
      }

      if (userParts) {
        // Generate AI response with Gemini
        const rawReply = await getGeminiReply(from, userParts, historySummary);
        const { cleanText, photoKeys, leadInfo } = extractTags(rawReply);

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

        // Capture qualified lead & notify owner
        if (leadInfo) {
          await handleCapturedLead(from, leadInfo);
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

  // For ongoing conversations, remind Gemini not to repeat the welcome greeting
  const turnParts = history.length > 0
    ? [
        ...userParts,
        { text: '\n[Internal note: Ongoing conversation. Do NOT say Asc, Hello, or welcome again. Answer directly.]' }
      ]
    : userParts;

  const contents = [
    ...history,
    {
      role: 'user',
      parts: turnParts
    }
  ];

  // Try Gemini 3.8 Flash first, then full Flash fallbacks before Flash Lite
  const modelsToTry = ['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.5-flash', 'gemini-3.5-flash-lite'];

  for (const modelName of modelsToTry) {
    try {
      const response = await ai.models.generateContent({
        model: modelName,
        contents,
        config: {
          systemInstruction: SYSTEM_INSTRUCTION,
          temperature: 0.2,
        }
      });

      const rawText = response.text || 'Walaal, fadlan dib noogu soo qor si aan kuugu caawino.';
      const replyText = formatForWhatsApp(rawText);

      // Save lightweight text-only history in memory (evict oldest user if map exceeds cap)
      const updatedHistory = [
        ...history,
        { role: 'user', parts: [{ text: historySummary }] },
        { role: 'model', parts: [{ text: replyText }] }
      ].slice(-MAX_HISTORY_MESSAGES);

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

  return 'Walaal! Nidaamka ayaa mashquul yar ku jira hadda. Fadlan daqiiqad ka dib isku day ama naga soo wac +45 26 74 65 39.';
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

// Helper function to send interactive quick-reply buttons (up to 3 buttons)
async function sendWhatsAppInteractiveButtons(to, bodyText, buttons) {
  try {
    const url = `https://graph.facebook.com/v21.0/${PHONE_NUMBER_ID}/messages`;

    const payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: to,
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: bodyText },
        action: {
          buttons: buttons.slice(0, 3).map((btn) => ({
            type: 'reply',
            reply: { id: btn.id, title: btn.title }
          }))
        }
      }
    };

    const response = await axios.post(url, payload, {
      headers: {
        Authorization: `Bearer ${WHATSAPP_TOKEN}`,
        'Content-Type': 'application/json'
      }
    });

    console.log(`🔘 Interactive buttons delivered to ${to} (Message ID: ${response.data?.messages?.[0]?.id})`);
  } catch (error) {
    console.error('❌ WhatsApp Interactive API Error:', error.response?.data || error.message);
    // Fallback to plain text if interactive fails
    await sendWhatsAppMessage(to, bodyText);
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
