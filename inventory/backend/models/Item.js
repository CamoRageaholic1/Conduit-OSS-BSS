"use strict";
const mongoose = require("mongoose");
const { Schema } = mongoose;

const ItemSchema = new Schema(
  {
    id:          { type: String, required: true, unique: true, index: true },
    name:        { type: String, required: true, trim: true },
    sku:         { type: String, default: "", trim: true },
    category: {
      type: String,
      required: true,
      enum: [
        "Construction Equipment",
        "Fiber Reels",
        "CPE",
        "Network Equipment",
        "Consumables",
      ],
    },
    qty:         { type: Number, default: 0, min: 0 },
    unit:        { type: String, default: "ea", trim: true },
    minStock:    { type: Number, default: 0, min: 0 },
    location:    { type: String, default: "", trim: true },
    notes:       { type: String, default: "", trim: true },
    status: {
      type:    String,
      default: "In Stock",
      enum:    ["In Stock", "Low Stock", "Out of Stock", "Archived"],
    },
    reelLength:   { type: Number },
    fiberType:    { type: String },
    model:        { type: String },
    manufacturer: { type: String },
    serialNumber: { type: String },
    assignedTo:   { type: String },
    jobSite:      { type: String },
  },
  { timestamps: true, versionKey: false }
);

ItemSchema.pre("save", function (next) {
  if (this.status !== "Archived") {
    if (this.qty === 0)                                  this.status = "Out of Stock";
    else if (this.minStock > 0 && this.qty <= this.minStock) this.status = "Low Stock";
    else                                                 this.status = "In Stock";
  }
  next();
});

ItemSchema.pre("findOneAndUpdate", function (next) {
  const update   = this.getUpdate();
  const qty      = update.$set?.qty      ?? update.qty;
  const minStock = update.$set?.minStock ?? update.minStock;
  const status   = update.$set?.status   ?? update.status;

  if (status === "Archived") return next();

  if (qty !== undefined) {
    let derived;
    if (qty === 0)                             derived = "Out of Stock";
    else if (minStock > 0 && qty <= minStock)  derived = "Low Stock";
    else                                       derived = "In Stock";

    if (update.$set) update.$set.status = derived;
    else             update.status      = derived;
  }
  next();
});

module.exports = mongoose.model("Item", ItemSchema);
