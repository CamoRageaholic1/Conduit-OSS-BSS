"use strict";
/**
 * middleware/auditLogger.js — Attach req.audit() helper to every request.
 *
 * Usage in route handlers:
 *   await req.audit("CREATE", "items", item.id, null, item.toObject());
 */

const AuditLog = require("../models/AuditLog");

module.exports = function auditLogger(req, res, next) {
  req.audit = async function (action, collection, docId, before = null, after = null, meta = null) {
    try {
      await AuditLog.create({
        action,
        collection,
        docId,
        userId:   req.user?.sub   || null,
        userName: req.user?.email || "system",
        userRole: req.user?.role  || null,
        before,
        after,
        meta,
        ts: new Date(),
      });
    } catch (err) {
      console.error("[audit] Failed to write audit log:", err.message);
    }
  };
  next();
};
