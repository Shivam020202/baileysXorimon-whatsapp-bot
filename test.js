// test.js - Test script to verify setup
require("dotenv").config();
const mysql = require("mysql2/promise");
const axios = require("axios");

console.log("🧪 Running setup tests...\n");

// Test 1: Environment Variables
console.log("1️⃣ Testing environment variables...");
const requiredEnvVars = [
  "ORIMON_API_KEY",
  "ORIMON_BOT_ID",
  "DB_HOST",
  "DB_USER",
  "DB_PASSWORD",
  "DB_DATABASE",
];

let envTestPassed = true;
for (const envVar of requiredEnvVars) {
  if (!process.env[envVar]) {
    console.error(`   ❌ ${envVar} is missing`);
    envTestPassed = false;
  } else {
    console.log(`   ✅ ${envVar} is set`);
  }
}

if (!envTestPassed) {
  console.error("\n❌ Environment variables test failed!");
  console.error(
    "Please check your .env file and ensure all required variables are set."
  );
  process.exit(1);
}

console.log("   ✅ All environment variables are set\n");

// Test 2: MySQL Database Connection
console.log("2️⃣ Testing MySQL database connection...");
async function testDatabase() {
  try {
    const connection = await mysql.createConnection({
      host: process.env.DB_HOST,
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_DATABASE,
    });

    await connection.execute("SELECT 1 as test");
    await connection.end();

    console.log("   ✅ Database connection successful\n");
    return true;
  } catch (error) {
    console.error("   ❌ Database connection failed:", error.message);
    console.error(
      "   Please check your database credentials and ensure MySQL is running.\n"
    );
    return false;
  }
}

// Test 3: Orimon AI API
console.log("3️⃣ Testing Orimon AI API...");
async function testOrimonAPI() {
  try {
    // Generate psid in the correct format: random_value + '_' + tenantId
    const randomValue = `test_${Date.now()}`;
    const psid = `${randomValue}_${process.env.ORIMON_BOT_ID}`;

    const payload = {
      type: "message",
      info: {
        psid: psid,
        sender: "user",
        tenantId: process.env.ORIMON_BOT_ID,
        platformName: "web",
      },
      message: {
        id: `test_msg_${Date.now()}`,
        type: "text",
        payload: {
          text: "Hello, this is a test message.",
        },
      },
    };

    const response = await axios.post(
      "https://channel-connector.orimon.ai/orimon/v1/conversation/api/message",
      payload,
      {
        headers: {
          authorization: `apiKey ${process.env.ORIMON_API_KEY}`,
          "Content-Type": "application/json",
        },
        timeout: 10000,
      }
    );

    if (response.data.status === "success") {
      console.log("   ✅ Orimon AI API connection successful");
      console.log(
        `   📝 Test response: "${response.data.data.messages[0].payload.text}"\n`
      );
      return true;
    } else {
      throw new Error("Invalid response format");
    }
  } catch (error) {
    console.error("   ❌ Orimon AI API test failed:", error.message);
    if (error.response) {
      console.error("   📄 Error details:", error.response.data);
    }
    console.error("   Please check your Orimon API credentials.\n");
    return false;
  }
}

// Run all tests
async function runTests() {
  const dbTest = await testDatabase();
  const orimonTest = await testOrimonAPI();

  console.log("📊 Test Results:");
  console.log(`   Environment Variables: ✅ Passed`);
  console.log(`   Database Connection: ${dbTest ? "✅ Passed" : "❌ Failed"}`);
  console.log(`   Orimon AI API: ${orimonTest ? "✅ Passed" : "❌ Failed"}`);

  if (dbTest && orimonTest) {
    console.log("\n🎉 All tests passed! Your bot is ready to run.");
    console.log("Run 'npm start' to start the WhatsApp bot.");
  } else {
    console.log(
      "\n❌ Some tests failed. Please fix the issues above before running the bot."
    );
    process.exit(1);
  }
}

runTests().catch((error) => {
  console.error("❌ Test runner error:", error);
  process.exit(1);
});
