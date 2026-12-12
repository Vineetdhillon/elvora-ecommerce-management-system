require("dotenv").config();
const Groq = require("groq-sdk");
const express = require("express");
const cors = require("cors");
const fs = require("fs");
const path = require("path");

const groq = new Groq({
    apiKey: process.env.GROQ_API_KEY
});

const app = express();

app.use(cors());
app.use(express.json());

// ----------------------
// Ecommerce REST API (auth, products, cart/orders, admin) - see api.js / db.js
// ----------------------

app.use("/api", require("./api"));

const faq = JSON.parse(
    fs.readFileSync(path.join(__dirname, "faq.json"), "utf8")
);
function saveChat(userMessage, botReply) {

    const filePath = path.join(__dirname, "chatlogs.json");

    let chats = [];

    if (fs.existsSync(filePath)) {

        const data = fs.readFileSync(filePath, "utf8");

        if (data.trim() !== "") {
            chats = JSON.parse(data);
        }
    }

    chats.push({
        user: userMessage,
        bot: botReply,
        time: new Date().toLocaleString()
    });

  
   
    fs.writeFileSync(filePath, JSON.stringify(chats, null, 2));

    console.log("Chat Saved");
}



app.post("/chat", async (req, res) => {
  try {
    const userQuestion = req.body.message;

    const faqData = faq
      .map(item => `Q: ${item.question}\nA: ${item.answer}`)
      .join("\n\n");

    const completion = await groq.chat.completions.create({
      messages: [
        {
          role: "system",
          content: `You are ELVORA Support, a friendly customer support chatbot.

Use the FAQ below to answer customer questions.

Understand the user's intent even when they use short words or different wording.
For example:
- "support" means contact support
- "return" means return policy
- "refund" means refund policy
- "payment" means payment-related FAQ
- "delivery" means delivery-related FAQ

If the user says "hi", "hello", "hey", "good morning",
"good afternoon", or "good evening", respond with a friendly greeting.
Do NOT use the fallback message for greetings.

For customer support questions, answer ONLY using information from the FAQ.

If the answer is not available in the FAQ, reply EXACTLY:
"Sorry, I couldn't find that information in our support database."

FAQ:
${faqData}

If the answer is not present, reply:
"Sorry, I couldn't find that information in our support database."`
        },
        {
          role: "user",
          content: userQuestion
        }
      ],
      model: "openai/gpt-oss-20b"
    });

    res.json({
      reply: completion.choices[0].message.content
    });

  } catch (error) {
    console.error(error);

    res.json({
      reply: "Server Error"
    });
  }
});

// ----------------------
// Support Ticket Route
// ----------------------

app.post("/ticket", (req, res) => {

    console.log(req.body);

    const ticket = req.body;

    const filePath = path.join(__dirname, "tickets.json");

    let tickets = [];

    if (fs.existsSync(filePath)) {

        const data = fs.readFileSync(filePath, "utf8");

        if (data.trim() !== "") {

            tickets = JSON.parse(data);

        }

    }

    const newTicket = {

        id: tickets.length + 1,

        name: ticket.name,

        email: ticket.email,

        issue: ticket.issue,

        status: "Pending",

        createdAt: new Date().toLocaleString()

    };

    tickets.push(newTicket);

    fs.writeFileSync(
        filePath,
        JSON.stringify(tickets, null, 2)
    );

    console.log("Ticket Saved");

    res.json({

        success: true,

        message: "Ticket Submitted Successfully"

    });

});

// ----------------------
// Serve the website (so you can just open http://localhost:3000)
// Only front-end files are served: server code, .env, data/ and *.json stay private.
// ----------------------

const PRIVATE_FILES = new Set(["server.js", "api.js", "db.js"]);
const PUBLIC_EXT = new Set([
    ".html", ".css", ".js", ".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp",
    ".ico", ".mp4", ".webm", ".woff", ".woff2", ".ttf"
]);

app.use((req, res, next) => {
    let p;
    try {
        p = decodeURIComponent(req.path).toLowerCase();
    } catch {
        return res.status(400).end();
    }
    const parts = p.split("/").filter(Boolean);
    if (parts.length === 0) return next(); // "/" -> index.html
    const file = parts[parts.length - 1];
    const blocked =
        parts.some(seg => seg.startsWith(".") || seg === "node_modules" || seg === "data") ||
        PRIVATE_FILES.has(file) ||
        !PUBLIC_EXT.has(path.extname(file));
    if (blocked) return res.status(404).send("Not found");
    next();
});

app.use(express.static(__dirname, { dotfiles: "ignore" }));

// JSON-friendly error handler (e.g. malformed request bodies)
app.use((err, req, res, next) => {
    console.error(err);
    res.status(err.status || 500).json({ error: "Request failed." });
});

// ----------------------
// Start Server
// ----------------------

const PORT = 3000;

app.listen(PORT, () => {

    console.log(`Server running on http://localhost:${PORT}`);

});