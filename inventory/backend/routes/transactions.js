"use strict";
const router      = require("express").Router();
const { v4: uuidv4 } = require("uuid");
const Item        = require("../models/Item");
const Transaction = require("../models/Transaction");

router.post("/", async (req, res, next) => {
  try {
    const { itemId, type, qty, personnel, jobSite, notes } = req.body || {};
    if (!itemId) return res.status(400).json({ ok: false, error: "itemId is required" });
    if (!["IN", "OUT"].includes((type || "").toUpperCase())) {
      return res.status(400).json({ ok: false, error: "type must be IN or OUT" });
    }
    const amount = Number(qty);
    if (!amount || amount < 1) return res.status(400).json({ ok: false, error: "qty must be a positive integer" });

    const txType = type.toUpperCase();
    const delta  = txType === "IN" ? amount : -amount;
    const filter = { id: itemId };
    if (txType === "OUT") filter.qty = { $gte: amount };

    const item = await Item.findOneAndUpdate(filter, { $inc: { qty: delta } }, { new: true });
    if (!item) {
      const exists = await Item.findOne({ id: itemId }).lean();
      if (!exists) return res.status(404).json({ ok: false, error: "Item not found" });
      return res.status(400).json({ ok: false, error: `Insufficient stock — available: ${exists.qty}` });
    }

    const qtyBefore = item.qty - delta;
    const tx = new Transaction({
      id:        uuidv4(),
      itemId,
      sku:       item.sku || "",
      type:      txType,
      qty:       amount,
      personnel: personnel || req.user?.email || "",
      jobSite:   jobSite   || "",
      notes:     notes     || "",
    });
    await tx.save();
    await req.audit("TRANSACTION", "transactions", tx.id, null, tx.toObject(), {
      itemId, itemName: item.name, qtyBefore, qtyAfter: item.qty, txType,
    });

    res.status(201).json({ ok: true, data: { transaction: tx.toObject(), item: item.toObject() } });
  } catch (err) { next(err); }
});

router.get("/", async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.itemId) filter.itemId = req.query.itemId;
    const txs = await Transaction.find(filter).sort({ ts: -1 }).limit(500).lean();
    res.json({ ok: true, data: txs });
  } catch (err) { next(err); }
});

module.exports = router;
