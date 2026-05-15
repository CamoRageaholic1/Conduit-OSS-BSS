"use strict";
const router   = require("express").Router();
const AuditLog = require("../models/AuditLog");

router.get("/", async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.docId)      filter.docId      = req.query.docId;
    if (req.query.collection) filter.collection = req.query.collection;
    if (req.query.action)     filter.action     = req.query.action.toUpperCase();
    if (req.query.userId)     filter.userId     = req.query.userId;

    const limit = Math.min(Number(req.query.limit) || 200, 500);
    const logs  = await AuditLog.find(filter).sort({ ts: -1 }).limit(limit).lean();
    res.json({ ok: true, data: logs });
  } catch (err) { next(err); }
});

module.exports = router;
