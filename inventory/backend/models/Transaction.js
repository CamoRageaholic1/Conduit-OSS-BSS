"use strict";
const mongoose = require("mongoose");
const { Schema } = mongoose;

const TransactionSchema = new Schema(
  {
    id:        { type: String, required: true, unique: true, index: true },
    itemId:    { type: String, required: true, index: true },
    sku:       { type: String, default: "" },
    type:      { type: String, required: true, enum: ["IN", "OUT"] },
    qty:       { type: Number, required: true, min: 1 },
    personnel: { type: String, default: "" },
    jobSite:   { type: String, default: "" },
    notes:     { type: String, default: "" },
    ts:        { type: Date, default: () => new Date(), index: true },
  },
  { versionKey: false }
);

module.exports = mongoose.model("Transaction", TransactionSchema);
