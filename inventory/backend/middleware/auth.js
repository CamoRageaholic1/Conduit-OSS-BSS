"use strict";
/**
 * middleware/auth.js — Conduit JWT verifier for the inventory API.
 *
 * Verifies HS256 tokens signed with JWT_SECRET (same secret as the Conduit
 * main API). Attaches req.user = { sub, email, role } from the JWT payload.
 * No DB lookup needed — Conduit's API owns user lifecycle.
 *
 * For v1 any valid Conduit JWT grants full access to inventory operations.
 * Role-based gating lives in the Conduit main API.
 */

const jwt = require("jsonwebtoken");

function authMiddleware(req, res, next) {
  const header = req.headers["authorization"] || "";
  const token  = header.startsWith("Bearer ") ? header.slice(7) : null;

  if (!token) {
    return res.status(401).json({ ok: false, error: "Authentication required" });
  }

  const secret = process.env.JWT_SECRET;
  if (!secret) {
    console.error("[auth] JWT_SECRET is not set");
    return res.status(500).json({ ok: false, error: "Server configuration error" });
  }

  try {
    const payload = jwt.verify(token, secret, { algorithms: ["HS256"] });
    req.user = {
      sub:   payload.sub,
      email: payload.email,
      role:  payload.role,
    };
    next();
  } catch (e) {
    const msg = e.name === "TokenExpiredError"
      ? "Session expired. Please log in again."
      : "Invalid token. Please log in again.";
    return res.status(401).json({ ok: false, error: msg });
  }
}

module.exports = authMiddleware;
