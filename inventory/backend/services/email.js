"use strict";
/**
 * services/email.js — Nodemailer SMTP transport for low-stock alerts.
 *
 * Set SMTP_* and ALERT_* env vars in .env (see .env.example).
 * If SMTP_HOST is not configured, verifyConnection() is a no-op.
 */

const nodemailer = require("nodemailer");

let _transport = null;

function getTransport() {
  if (_transport) return _transport;
  _transport = nodemailer.createTransport({
    host:               process.env.SMTP_HOST,
    port:               Number(process.env.SMTP_PORT) || 587,
    secure:             process.env.SMTP_SECURE === "true",
    auth:               { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    connectionTimeout:  10_000,
    greetingTimeout:    10_000,
  });
  return _transport;
}

async function verifyConnection() {
  if (!process.env.SMTP_HOST) {
    console.log("[email] SMTP_HOST not set — skipping SMTP verify");
    return;
  }
  await getTransport().verify();
  console.log("[email] SMTP connection verified");
}

function buildSubject(items) {
  return `Conduit Inventory: ${items.length} item${items.length !== 1 ? "s" : ""} need restocking`;
}

function buildText(items, runTime) {
  const lines = [
    "Conduit Inventory — Restock Alert",
    `Generated: ${runTime}`,
    "",
    `${items.length} item(s) at or below minimum stock:`,
    "",
    ...items.map(i => {
      const st = i.qty === 0 ? "OUT OF STOCK" : "LOW STOCK";
      return `${i.name} (${i.sku}) — qty: ${i.qty} ${i.unit}, min: ${i.minStock} — ${st}`;
    }),
    "",
    "Conduit Inventory — Automated Alert",
  ];
  return lines.join("\n");
}

async function sendLowStockAlert(items, to, cc) {
  if (!items || items.length === 0) return { sent: false, reason: "no_items" };

  const from    = process.env.EMAIL_FROM || process.env.SMTP_USER;
  const runTime = new Date().toLocaleString("en-US", {
    dateStyle: "full", timeStyle: "short", timeZone: "America/New_York",
  });

  const info = await getTransport().sendMail({
    from, to, cc,
    subject: buildSubject(items),
    text:    buildText(items, runTime),
  });

  console.log(`[email] Alert sent to ${to} — messageId: ${info.messageId}`);
  return { sent: true, messageId: info.messageId, to, itemCount: items.length };
}

async function sendTestEmail(to) {
  const info = await getTransport().sendMail({
    from:    process.env.EMAIL_FROM || process.env.SMTP_USER,
    to,
    subject: "Conduit Inventory — SMTP Connection Test",
    text:    "SMTP is configured correctly. Conduit Inventory alerts are enabled.",
  });
  return { sent: true, messageId: info.messageId };
}

module.exports = { verifyConnection, sendLowStockAlert, sendTestEmail };
