"use strict";
const SKIP_SANITIZE = new Set(["password", "passwordHash", "token"]);

function sanitize(str, maxLen = 500) {
  if (typeof str !== "string") return str;
  return str.trim().slice(0, maxLen).replace(/<[^>]*>/g, "");
}

function sanitizeBody(maxLengths = {}) {
  return (req, res, next) => {
    if (!req.body || typeof req.body !== "object") {
      return res.status(400).json({ ok: false, error: "Request body must be a JSON object" });
    }
    for (const key of Object.keys(req.body)) {
      if (SKIP_SANITIZE.has(key)) continue;
      if (typeof req.body[key] === "string") {
        req.body[key] = sanitize(req.body[key], maxLengths[key] || 500);
      }
    }
    next();
  };
}

module.exports = { sanitize, sanitizeBody };
