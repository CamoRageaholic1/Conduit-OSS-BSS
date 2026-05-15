"use strict";
const router    = require("express").Router();
const Item      = require("../models/Item");
const email     = require("../services/email");
const scheduler = require("../services/scheduler");

router.get("/", async (req, res, next) => {
  try {
    const items = await Item.find({ status: { $in: ["Low Stock", "Out of Stock"] } }).lean();
    res.json({ ok: true, data: items });
  } catch (err) { next(err); }
});

router.post("/send", async (req, res, next) => {
  try {
    const items = await Item.find({ status: { $in: ["Low Stock", "Out of Stock"] } }).lean();
    if (items.length === 0) {
      return res.json({ ok: true, data: { message: "No low-stock items — email not sent" } });
    }
    const to = process.env.ALERT_MANAGER_EMAIL;
    const cc = process.env.ALERT_CC_EMAIL;
    if (!to) return res.status(500).json({ ok: false, error: "ALERT_MANAGER_EMAIL not configured" });
    await email.sendLowStockAlert(items, to, cc);
    res.json({ ok: true, data: { message: `Alert sent to ${to}`, count: items.length } });
  } catch (err) { next(err); }
});

router.get("/scheduler", (req, res) => {
  res.json({ ok: true, data: scheduler.status() });
});

module.exports = router;
