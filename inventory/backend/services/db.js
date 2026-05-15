"use strict";
const mongoose = require("mongoose");

let _connected = false;

function MONGODB_URI() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is not set in environment");
  return uri;
}

function redactUri(uri) {
  try { return uri.replace(/:\/\/[^@]+@/, "://***:***@"); }
  catch { return "(unparseable)"; }
}

async function connect() {
  if (_connected) return;
  await mongoose.connect(MONGODB_URI(), {
    serverSelectionTimeoutMS: 8000,
    socketTimeoutMS:          45000,
  });
  _connected = true;
  console.log("[db] Connected to MongoDB:", redactUri(MONGODB_URI()));

  mongoose.connection.on("disconnected", () => {
    _connected = false;
    console.warn("[db] MongoDB disconnected");
  });
  mongoose.connection.on("reconnected", () => {
    _connected = true;
    console.log("[db] MongoDB reconnected");
  });
}

function status() {
  const states = ["disconnected", "connected", "connecting", "disconnecting"];
  return {
    connected: _connected,
    state:     states[mongoose.connection.readyState] || "unknown",
    uri:       _connected ? redactUri(MONGODB_URI()) : null,
  };
}

module.exports = { connect, status };
