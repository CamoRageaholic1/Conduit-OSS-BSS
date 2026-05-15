"use strict";
/**
 * routes/inventory.js — Inventory CRUD
 *
 * GET    /api/inventory/items                   all non-archived items grouped by category
 * GET    /api/inventory/items/:category         items in one category
 * GET    /api/inventory/items/:category/:id     single item
 * POST   /api/inventory/items/:category         create item
 * POST   /api/inventory/items/:category/bulk    bulk import
 * PATCH  /api/inventory/items/:category/:id     update item
 * DELETE /api/inventory/items/:category/:id     soft-archive item
 */

const router = require("express").Router();
const { v4: uuidv4 } = require("uuid");
const Item = require("../models/Item");

const CATEGORIES = [
  "Construction Equipment",
  "Fiber Reels",
  "CPE",
  "Network Equipment",
  "Consumables",
];

const ALLOWED_ITEM_FIELDS = [
  "name", "sku", "category", "qty", "unit", "minStock", "location",
  "notes", "reelLength", "fiberType", "model", "manufacturer",
  "serialNumber", "assignedTo", "jobSite",
];

router.get("/", async (req, res, next) => {
  try {
    const filter = { status: { $ne: "Archived" } };
    if (req.query.search) {
      const re = new RegExp(req.query.search, "i");
      filter.$or = [{ name: re }, { sku: re }, { serialNumber: re }];
    }
    if (req.query.status) filter.status = req.query.status;

    const items   = await Item.find(filter).lean();
    const grouped = {};
    for (const cat of CATEGORIES) grouped[cat] = [];
    for (const item of items) {
      if (grouped[item.category]) grouped[item.category].push(item);
    }
    res.json({ ok: true, data: grouped });
  } catch (err) { next(err); }
});

router.get("/dashboard", async (req, res, next) => {
  try {
    const [totalItems, lowStockItems, recentTxs] = await Promise.all([
      Item.countDocuments({ status: { $ne: "Archived" } }),
      Item.countDocuments({ status: { $in: ["Low Stock", "Out of Stock"] } }),
      require("../models/Transaction").find().sort({ ts: -1 }).limit(5).lean(),
    ]);
    res.json({ ok: true, data: { totalItems, lowStockItems, recentTransactions: recentTxs } });
  } catch (err) { next(err); }
});

router.get("/:category", async (req, res, next) => {
  try {
    const cat = decodeURIComponent(req.params.category);
    if (!CATEGORIES.includes(cat)) {
      return res.status(400).json({ ok: false, error: `Unknown category: ${cat}` });
    }
    const items = await Item.find({ category: cat, status: { $ne: "Archived" } }).lean();
    res.json({ ok: true, data: items });
  } catch (err) { next(err); }
});

router.get("/:category/:id", async (req, res, next) => {
  try {
    const item = await Item.findOne({ id: req.params.id }).lean();
    if (!item) return res.status(404).json({ ok: false, error: "Item not found" });
    res.json({ ok: true, data: item });
  } catch (err) { next(err); }
});

router.post("/:category", async (req, res, next) => {
  if (req.params.category === "bulk") return next();
  try {
    const cat = decodeURIComponent(req.params.category);
    if (!CATEGORIES.includes(cat)) {
      return res.status(400).json({ ok: false, error: `Unknown category: ${cat}` });
    }
    const body = req.body || {};
    const item = new Item({
      id:           body.id       || `${Date.now()}-${uuidv4().slice(0, 6)}`,
      name:         body.name,
      sku:          body.sku,
      category:     cat,
      qty:          body.qty      ?? 0,
      unit:         body.unit     || "ea",
      minStock:     body.minStock ?? 0,
      location:     body.location,
      notes:        body.notes,
      reelLength:   body.reelLength,
      fiberType:    body.fiberType,
      model:        body.model,
      manufacturer: body.manufacturer,
      serialNumber: body.serialNumber,
      assignedTo:   body.assignedTo,
      jobSite:      body.jobSite,
    });
    await item.save();
    await req.audit("CREATE", "items", item.id, null, item.toObject(), { category: cat });
    res.status(201).json({ ok: true, data: item.toObject() });
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ ok: false, error: "Item ID already exists" });
    next(err);
  }
});

router.post("/:category/bulk", async (req, res, next) => {
  try {
    const cat = decodeURIComponent(req.params.category);
    if (!CATEGORIES.includes(cat)) {
      return res.status(400).json({ ok: false, error: `Unknown category: ${cat}` });
    }
    const rows = req.body?.items;
    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ ok: false, error: "items array is required" });
    }
    if (rows.length > 500) {
      return res.status(400).json({ ok: false, error: "Max 500 items per bulk import" });
    }
    const created = [], errors = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      try {
        const item = new Item({
          id:           row.id       || `${Date.now()}-${uuidv4().slice(0, 6)}`,
          name:         row.name,
          sku:          row.sku      || "",
          category:     cat,
          qty:          Number(row.qty)      || 0,
          unit:         row.unit     || "ea",
          minStock:     Number(row.minStock) || 0,
          location:     row.location || "",
          notes:        row.notes    || "",
          reelLength:   row.reelLength ? Number(row.reelLength) : undefined,
          fiberType:    row.fiberType  || undefined,
          model:        row.model      || undefined,
          manufacturer: row.manufacturer || undefined,
          serialNumber: row.serialNumber || undefined,
          assignedTo:   row.assignedTo   || undefined,
          jobSite:      row.jobSite      || undefined,
        });
        await item.save();
        created.push(item.toObject());
        await req.audit("CREATE", "items", item.id, null, item.toObject(), { category: cat, bulk: true, rowIndex: i });
      } catch (e) {
        errors.push({ row: i + 1, name: row.name || "(unnamed)", error: e.message });
      }
    }
    res.status(201).json({ ok: true, data: { created: created.length, errors: errors.length, items: created, errorDetails: errors } });
  } catch (err) { next(err); }
});

router.patch("/:category/:id", async (req, res, next) => {
  try {
    const item = await Item.findOne({ id: req.params.id });
    if (!item) return res.status(404).json({ ok: false, error: "Item not found" });
    const before = item.toObject();
    const body   = req.body || {};
    for (const field of ALLOWED_ITEM_FIELDS) {
      if (field in body) item[field] = body[field];
    }
    await item.save();
    await req.audit("UPDATE", "items", item.id, before, item.toObject());
    res.json({ ok: true, data: item.toObject() });
  } catch (err) { next(err); }
});

router.delete("/:category/:id", async (req, res, next) => {
  try {
    const item = await Item.findOne({ id: req.params.id });
    if (!item) return res.status(404).json({ ok: false, error: "Item not found" });
    const before = item.toObject();
    item.status  = "Archived";
    await item.save();
    await req.audit("DELETE", "items", item.id, before, null);
    res.json({ ok: true, data: { message: "Item archived" } });
  } catch (err) { next(err); }
});

module.exports = router;
