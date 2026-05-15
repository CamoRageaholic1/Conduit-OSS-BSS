"use strict";
const mongoose = require("mongoose");
const { Schema } = mongoose;

const AuditLogSchema = new Schema(
  {
    action:     { type: String, required: true, enum: ["CREATE", "UPDATE", "DELETE", "TRANSACTION", "LOGIN", "PASSWORD_CHANGE"], index: true },
    collection: { type: String, required: true, index: true },
    docId:      { type: String, index: true },
    userId:     { type: String, index: true },
    userName:   { type: String, default: "system" },
    userRole:   { type: String },
    before:     { type: Schema.Types.Mixed, default: null },
    after:      { type: Schema.Types.Mixed, default: null },
    meta:       { type: Schema.Types.Mixed, default: null },
    ts:         { type: Date, default: () => new Date(), index: true },
  },
  { versionKey: false }
);

module.exports = mongoose.model("AuditLog", AuditLogSchema);
