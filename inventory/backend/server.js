"use strict";
/**
 * server.js — Conduit Inventory API
 *
 * Listens on PORT (default 5001).
 * All routes are mounted under /api/inventory/* so Caddy can reverse-proxy
 * the path prefix from the main Conduit domain.
 *
 * JWT tokens must be issued by the Conduit main API (same JWT_SECRET).
 */

require("dotenv").config({ quiet: true });

const express       = require("express");
const cors          = require("cors");
const helmet        = require("helmet");
const morgan        = require("morgan");
const authMiddleware           = require("./middleware/auth");
const auditLogger              = require("./middleware/auditLogger");
const { apiLimiter, globalLimiter } = require("./middleware/rateLimiter");
const { sanitizeBody }         = require("./middleware/validate");
const scheduler                = require("./services/scheduler");
const email                    = require("./services/email");
const db                       = require("./services/db");

const app  = express();
const PORT = Number(process.env.PORT) || 5001;

app.set("trust proxy", 1);
app.use(helmet());
app.use(morgan("combined"));
app.use(express.json({ limit: "1mb" }));

const allowedOrigins = (process.env.ALLOWED_ORIGINS || "http://localhost:5173")
  .split(",")
  .map(s => s.trim());

app.use(cors({
  origin: (origin, cb) => {
    if (!origin || allowedOrigins.includes(origin)) return cb(null, true);
    cb(new Error(`CORS: Origin ${origin} not allowed`));
  },
  methods:     ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
  credentials: true,
}));

app.use(globalLimiter);
app.use("/api", apiLimiter);

// JWT guard + audit logger on all /api/inventory/* routes
app.use("/api/inventory", authMiddleware);
app.use("/api/inventory", auditLogger);
app.use("/api/inventory", sanitizeBody());

app.use("/api/inventory/items",        require("./routes/inventory"));
app.use("/api/inventory/transactions", require("./routes/transactions"));
app.use("/api/inventory/alerts",       require("./routes/alerts"));
app.use("/api/inventory/audit",        require("./routes/audit"));

app.get("/health", (req, res) => res.json({ status: "ok", service: "conduit-inventory-api" }));

app.use((req, res) => {
  res.status(404).json({ ok: false, error: `Route not found: ${req.method} ${req.path}` });
});

app.use((err, req, res, _next) => {
  console.error("[error]", err.stack || err.message);
  const message = process.env.NODE_ENV === "production"
    ? "Internal server error"
    : (err.message || "Internal server error");
  res.status(500).json({ ok: false, error: message });
});

async function start() {
  console.log("[startup] Connecting to MongoDB");
  try {
    await db.connect();
  } catch (e) {
    console.error("[startup] MongoDB FAILED:", e.message);
    console.error("          Check MONGODB_URI in .env");
    process.exit(1);
  }

  if (process.env.SMTP_HOST) {
    try {
      await email.verifyConnection();
    } catch (e) {
      console.warn("[startup] SMTP verify failed:", e.message, "— alerts disabled");
    }
  }

  scheduler.start();

  app.listen(PORT, "127.0.0.1", () => {
    console.log(`Conduit Inventory API listening on http://127.0.0.1:${PORT}`);
    console.log(`  Health:  http://127.0.0.1:${PORT}/health`);
    console.log(`  API:     http://127.0.0.1:${PORT}/api/inventory/items`);
  });
}

start().catch(err => {
  console.error("[fatal]", err);
  process.exit(1);
});
