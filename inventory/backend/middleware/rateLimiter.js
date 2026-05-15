"use strict";
const rateLimit = require("express-rate-limit");

const WINDOW_MS = 15 * 60 * 1000;

function getClientIp(req) {
  return req.headers["cf-connecting-ip"]
    || req.headers["x-forwarded-for"]?.split(",")[0]?.trim()
    || req.ip;
}

const apiLimiter = rateLimit({
  windowMs:        WINDOW_MS,
  max:             300,
  standardHeaders: true,
  legacyHeaders:   false,
  keyGenerator:    getClientIp,
  message:         { ok: false, error: "Rate limit exceeded" },
});

const globalLimiter = rateLimit({
  windowMs:        WINDOW_MS,
  max:             500,
  standardHeaders: true,
  legacyHeaders:   false,
  keyGenerator:    getClientIp,
  message:         { ok: false, error: "Too many requests" },
});

module.exports = { apiLimiter, globalLimiter };
