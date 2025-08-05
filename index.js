// index.js - Main WhatsApp Bot with Baileys and Orimon AI
require("dotenv").config();

const {
  default: makeWASocket,
  AuthenticationState,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  Browsers,
} = require("@whiskeysockets/baileys");

const { Boom } = require("@hapi/boom");
const P = require("pino");
const qrcode = require("qrcode-terminal");
const axios = require("axios");
const mysql = require("mysql2/promise");

// Validate environment variables
const requiredEnvVars = [
  "ORIMON_API_KEY",
  "ORIMON_BOT_ID",
  "DB_HOST",
  "DB_USER",
  "DB_PASSWORD",
  "DB_DATABASE",
];

for (const envVar of requiredEnvVars) {
  if (!process.env[envVar]) {
    console.error(`ERROR: ${envVar} is not set in .env file!`);
    process.exit(1);
  }
}

console.log("✅ Environment variables loaded successfully");

// Orimon API Configuration
const ORIMON_CONFIG = {
  apiKey: process.env.ORIMON_API_KEY,
  botId: process.env.ORIMON_BOT_ID,
  baseUrl: "https://channel-connector.orimon.ai/orimon/v1/conversation/api",
  headers: {
    authorization: `apiKey ${process.env.ORIMON_API_KEY}`,
    "Content-Type": "application/json",
  },
};

// Database Configuration
const dbConfig = {
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_DATABASE,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
};

let dbPool;

// User session management
const userSessions = new Map();

// User session class
class UserSession {
  constructor(phoneNumber) {
    this.phoneNumber = phoneNumber;
    this.conversationHistory = [];
    this.lastActivity = Date.now();
    this.orimonSessionId = null;
  }
}

// Initialize database
async function initDatabase() {
  try {
    dbPool = mysql.createPool(dbConfig);

    // Test connection
    const connection = await dbPool.getConnection();
    console.log("✅ Database connected successfully");

    // Create tables if they don't exist
    await createTables(connection);
    connection.release();
  } catch (error) {
    console.error("❌ Database connection failed:", error);
    process.exit(1);
  }
}

// Create database tables
async function createTables(connection) {
  const createLeadsTable = `
    CREATE TABLE IF NOT EXISTS leads (
      id INT AUTO_INCREMENT PRIMARY KEY,
      phone_number VARCHAR(50) NOT NULL,
      name VARCHAR(255),
      email VARCHAR(255),
      company VARCHAR(255),
      requirements TEXT,
      budget VARCHAR(255),
      timeline VARCHAR(255),
      orimon_session_id VARCHAR(255),
      conversation_history JSON,
      status ENUM('collecting', 'completed', 'abandoned') DEFAULT 'collecting',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      completed_at TIMESTAMP NULL,
      INDEX idx_phone (phone_number),
      INDEX idx_status (status),
      INDEX idx_created (created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `;

  const createConversationsTable = `
    CREATE TABLE IF NOT EXISTS conversations (
      id INT AUTO_INCREMENT PRIMARY KEY,
      phone_number VARCHAR(50) NOT NULL,
      user_message TEXT,
      ai_response TEXT,
      orimon_session_id VARCHAR(255),
      message_timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_phone (phone_number),
      INDEX idx_session (orimon_session_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `;

  await connection.execute(createLeadsTable);
  await connection.execute(createConversationsTable);
  console.log("✅ Database tables created/verified");
}

// Store conversation in database
async function storeConversation(
  phoneNumber,
  userMessage,
  aiResponse,
  orimonSessionId
) {
  try {
    const query = `
      INSERT INTO conversations (phone_number, user_message, ai_response, orimon_session_id)
      VALUES (?, ?, ?, ?)
    `;
    await dbPool.execute(query, [
      phoneNumber,
      userMessage,
      aiResponse,
      orimonSessionId,
    ]);
  } catch (error) {
    console.error("Error storing conversation:", error);
  }
}

// Store lead in database
async function storeLead(leadData) {
  try {
    const query = `
      INSERT INTO leads (
        phone_number, name, email, company, requirements, budget, timeline,
        orimon_session_id, conversation_history, status, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;

    const values = [
      leadData.phoneNumber,
      leadData.name || null,
      leadData.email || null,
      leadData.company || null,
      leadData.requirements || null,
      leadData.budget || null,
      leadData.timeline || null,
      leadData.orimonSessionId || null,
      JSON.stringify(leadData.conversationHistory || []),
      "completed",
      new Date(),
    ];

    const [result] = await dbPool.execute(query, values);
    console.log("✅ Lead stored in database with ID:", result.insertId);
    return result.insertId;
  } catch (error) {
    console.error("❌ Error storing lead:", error);
    throw error;
  }
}

// Orimon AI API call
async function callOrimonAI(message, sessionId = null) {
  try {
    console.log("🤖 Calling Orimon AI:", message.substring(0, 50) + "...");

    // Generate psid in the correct format: random_value + '_' + tenantId
    const randomValue =
      sessionId ||
      `wa_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const psid = `${randomValue}_${ORIMON_CONFIG.botId}`;

    const payload = {
      type: "message",
      info: {
        psid: psid,
        sender: "user",
        tenantId: ORIMON_CONFIG.botId,
        platformName: "web",
      },
      message: {
        id: `msg_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
        type: "text",
        payload: {
          text: message,
        },
      },
    };

    const response = await axios.post(
      `${ORIMON_CONFIG.baseUrl}/message`,
      payload,
      {
        headers: ORIMON_CONFIG.headers,
        timeout: 15000,
      }
    );

    if (response.data.status === "success" && response.data.data?.messages) {
      const firstMessage = response.data.data.messages[0];

      return {
        response:
          firstMessage.payload.text ||
          "I'm here to help! Could you please rephrase your question?",
        sessionId: response.data.data.sessionId || psid,
        chatLogId: firstMessage.chatLogId,
        psid: response.data.data.psid,
        timestamp: firstMessage.timestamp,
      };
    } else {
      throw new Error("Invalid response format from Orimon API");
    }
  } catch (error) {
    console.error("❌ Orimon AI API error:", error.message);

    return {
      response: getFallbackResponse(message),
      sessionId: sessionId || `fallback_${Date.now()}`,
      chatLogId: null,
      psid: null,
      timestamp: new Date().toISOString(),
    };
  }
}

// Fallback response system
function getFallbackResponse(message) {
  const userMessage = message.toLowerCase();

  if (
    userMessage.includes("hello") ||
    userMessage.includes("hi") ||
    userMessage.includes("hey")
  ) {
    return "Hello! 👋 I'm here to help you with your queries. How can I assist you today?";
  } else if (userMessage.includes("service") || userMessage.includes("offer")) {
    return "I'd be happy to tell you about our services! What specific information are you looking for?";
  } else if (
    userMessage.includes("price") ||
    userMessage.includes("cost") ||
    userMessage.includes("quote")
  ) {
    return "I'd be happy to provide you with pricing information! Let me gather some details to give you the most accurate quote.";
  } else {
    return "Thank you for your message! 😊 I'm here to help you. Could you please tell me more about what you're looking for?";
  }
}

// Extract lead data from natural conversation flow
function extractLeadFromConversation(conversationHistory, phoneNumber) {
  const leadData = {
    phoneNumber: phoneNumber,
    name: null,
    email: null,
    company: null,
    requirements: null,
    budget: null,
    timeline: null,
    orimonSessionId: null,
    conversationHistory: conversationHistory,
    startTime: new Date().toISOString(),
    isComplete: false,
  };

  // Combine all user messages to analyze
  const allUserMessages = conversationHistory
    .filter((msg) => msg.role === "user")
    .map((msg) => msg.content)
    .join(" ");

  // Extract patterns from conversation

  // Email pattern
  const emailMatch = allUserMessages.match(
    /([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/
  );
  if (emailMatch) {
    leadData.email = emailMatch[1];
  }

  // Phone pattern (Indian numbers, international format)
  const phoneMatch = allUserMessages.match(
    /(\+?\d{1,3}[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/
  );

  // Name pattern - look for "my name is", "I'm", "I am"
  const nameMatch = allUserMessages.match(
    /(?:my name is|i'm|i am|call me)\s+([a-zA-Z\s]{2,30})/i
  );
  if (nameMatch) {
    leadData.name = nameMatch[1].trim();
  }

  // Budget pattern - look for numbers with currency or budget keywords
  const budgetMatch = allUserMessages.match(
    /(?:budget|cost|price|spend)(?:.*?)(\$?\d+(?:,\d{3})*(?:\.\d{2})?|\d+(?:\s?(?:rupees|dollars|k|thousand|lakh)))/i
  );
  if (budgetMatch) {
    leadData.budget = budgetMatch[1];
  }

  // Timeline pattern
  const timelineMatch = allUserMessages.match(
    /(?:timeline|time|when|schedule|by|within|in)\s+(\d+\s+(?:days?|weeks?|months?|years?))/i
  );
  if (timelineMatch) {
    leadData.timeline = timelineMatch[1];
  }

  // Company pattern - look after work/company keywords
  const companyMatch = allUserMessages.match(
    /(?:work at|company|from|employed by)\s+([a-zA-Z\s&]{2,50})/i
  );
  if (companyMatch) {
    leadData.company = companyMatch[1].trim();
  }

  // Requirements - look for health/medical concerns or service needs
  const requirementPatterns = [
    /(?:need|want|looking for|require|interested in)\s+([a-zA-Z\s]{3,100})/i,
    /(?:suffering from|problem with|issue with)\s+([a-zA-Z\s]{3,50})/i,
    /(?:treatment for|consultation for|help with)\s+([a-zA-Z\s]{3,50})/i,
  ];

  for (const pattern of requirementPatterns) {
    const match = allUserMessages.match(pattern);
    if (match && !leadData.requirements) {
      leadData.requirements = match[1].trim();
      break;
    }
  }

  // Check if we have enough data to consider it a complete lead
  const hasEssentialInfo =
    leadData.email || (leadData.name && (leadData.requirements || budgetMatch));
  const hasContactInfo = leadData.email || phoneMatch;

  if (hasEssentialInfo && hasContactInfo) {
    leadData.isComplete = true;
    console.log("🎯 Lead data extracted:", {
      name: leadData.name,
      email: leadData.email,
      requirements: leadData.requirements,
      budget: leadData.budget,
    });
  }

  return leadData;
}

// Test Orimon AI connection
async function testOrimonAI() {
  try {
    console.log("🧪 Testing Orimon AI connection...");
    const result = await callOrimonAI("Hello, this is a test message.");
    console.log("✅ Orimon AI test successful");
    return true;
  } catch (error) {
    console.error("❌ Orimon AI test failed:", error);
    return false;
  }
}

// Main WhatsApp Bot function
async function startWhatsAppBot() {
  const { state, saveCreds } = await useMultiFileAuthState("auth_info_baileys");

  // Note: makeInMemoryStore removed as it's not available in current Baileys version
  // This doesn't affect core functionality

  const { version, isLatest } = await fetchLatestBaileysVersion();
  console.log(`🚀 Using WA v${version.join(".")}, isLatest: ${isLatest}`);

  const sock = makeWASocket({
    version,
    logger: P({ level: "silent" }),
    printQRInTerminal: false,
    auth: state,
    browser: Browsers.macOS("Desktop"),
    generateHighQualityLinkPreview: true,
  });

  // Note: store.bind(sock.ev) removed since store is not available

  // Handle connection updates
  sock.ev.on("connection.update", async (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      console.log("📱 Scan the QR code below to connect WhatsApp:");
      qrcode.generate(qr, { small: true });
    }

    if (connection === "close") {
      const shouldReconnect =
        lastDisconnect?.error?.output?.statusCode !==
        DisconnectReason.loggedOut;

      console.log("❌ Connection closed due to:", lastDisconnect?.error);

      if (shouldReconnect) {
        console.log("🔄 Reconnecting...");
        setTimeout(startWhatsAppBot, 3000);
      }
    } else if (connection === "open") {
      console.log("✅ WhatsApp connected successfully!");

      // Test Orimon AI
      const orimonWorking = await testOrimonAI();
      if (!orimonWorking) {
        console.error(
          "⚠️ WARNING: Orimon AI connection failed! Using fallback responses."
        );
      }
    }
  });

  // Handle credentials update
  sock.ev.on("creds.update", saveCreds);

  // Handle incoming messages
  sock.ev.on("messages.upsert", async (m) => {
    const message = m.messages[0];

    if (!message.message || message.key.fromMe) return;

    const phoneNumber = message.key.remoteJid;
    const messageText =
      message.message.conversation ||
      message.message.extendedTextMessage?.text ||
      "";

    if (!messageText.trim() || phoneNumber.includes("@g.us")) return;

    console.log(`📩 New message from ${phoneNumber}: ${messageText}`);

    try {
      // Get or create user session
      let session = userSessions.get(phoneNumber);
      if (!session) {
        session = new UserSession(phoneNumber);
        userSessions.set(phoneNumber, session);
        console.log(`👤 Created new session for ${phoneNumber}`);
      }

      session.lastActivity = Date.now();

      // Always handle with Orimon AI - no separate lead collection mode
      await handleRegularConversation(sock, message, session, messageText);
    } catch (error) {
      console.error("❌ Error handling message:", error);
      await sock.sendMessage(phoneNumber, {
        text: "Sorry, I encountered an error. Please try again in a moment.",
      });
    }
  });

  return sock;
}

// Handle regular conversation
async function handleRegularConversation(sock, message, session, messageText) {
  const phoneNumber = message.key.remoteJid;

  try {
    // Add to conversation history
    session.conversationHistory.push({
      role: "user",
      content: messageText,
      timestamp: new Date().toISOString(),
    });

    // Keep history manageable
    if (session.conversationHistory.length > 10) {
      session.conversationHistory = session.conversationHistory.slice(-10);
    }

    // ALWAYS call Orimon AI - let it handle everything
    const orimonResult = await callOrimonAI(
      messageText,
      session.orimonSessionId
    );

    // Update session
    if (orimonResult.sessionId) {
      session.orimonSessionId = orimonResult.sessionId;
    }

    // Add AI response to history
    session.conversationHistory.push({
      role: "assistant",
      content: orimonResult.response,
      timestamp: new Date().toISOString(),
    });

    // Store conversation in database
    await storeConversation(
      phoneNumber,
      messageText,
      orimonResult.response,
      session.orimonSessionId
    );

    // Send Orimon's response
    await sock.sendMessage(phoneNumber, { text: orimonResult.response });
    console.log("✅ Response sent to user");

    // Check if this conversation contains lead information
    const leadData = extractLeadFromConversation(
      session.conversationHistory,
      phoneNumber
    );
    if (leadData && leadData.isComplete) {
      console.log("🎯 Complete lead detected from conversation!");
      await storeLead(leadData);
      console.log("✅ Lead stored successfully!");
    }
  } catch (error) {
    console.error("❌ Error in regular conversation:", error);
    await sock.sendMessage(phoneNumber, {
      text: "I'm here to help! Could you please rephrase your question?",
    });
  }
}

// Clean up old sessions
setInterval(() => {
  const now = Date.now();
  const oneHour = 60 * 60 * 1000;

  for (const [phoneNumber, session] of userSessions.entries()) {
    if (now - session.lastActivity > oneHour) {
      userSessions.delete(phoneNumber);
      console.log(`🧹 Cleaned up session for ${phoneNumber}`);
    }
  }
}, 60 * 60 * 1000);

// Graceful shutdown
process.on("SIGINT", async () => {
  console.log("🛑 Shutting down bot...");
  if (dbPool) {
    await dbPool.end();
  }
  process.exit(0);
});

// Start the application
async function main() {
  console.log("🤖 Starting WhatsApp AI Chatbot with Baileys & Orimon...");

  // Initialize database
  await initDatabase();

  // Start WhatsApp bot
  await startWhatsAppBot();
}

// Run the bot
main().catch((error) => {
  console.error("❌ Fatal error:", error);
  process.exit(1);
});

module.exports = {
  userSessions,
  callOrimonAI,
  dbPool,
};
