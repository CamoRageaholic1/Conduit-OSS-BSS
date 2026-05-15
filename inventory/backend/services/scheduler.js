"use strict";
const cron  = require("node-cron");
const Item  = require("../models/Item");
const email = require("./email");

const SCHEDULE = () => process.env.ALERT_CRON_SCHEDULE || "0 6 * * *";

let _task = null, _running = false, _lastRun = null, _lastErr = null;

async function runCheck() {
  console.log("[scheduler] Running low-stock check");
  try {
    const items = await Item.find({ status: { $in: ["Low Stock", "Out of Stock"] } }).lean();
    _lastRun = new Date();
    _lastErr = null;

    if (items.length === 0) { console.log("[scheduler] No low-stock items"); return; }

    const to = process.env.ALERT_MANAGER_EMAIL;
    const cc = process.env.ALERT_CC_EMAIL;
    if (!to) { console.warn("[scheduler] ALERT_MANAGER_EMAIL not set — skipping email"); return; }

    await email.sendLowStockAlert(items, to, cc);
    console.log(`[scheduler] Alert sent for ${items.length} items`);
  } catch (err) {
    _lastErr = err.message;
    console.error("[scheduler] Error:", err.message);
  }
}

function start() {
  if (_task) { console.log("[scheduler] Already running"); return; }
  const schedule = SCHEDULE();
  if (!cron.validate(schedule)) { console.error(`[scheduler] Invalid cron: "${schedule}"`); return; }
  _task    = cron.schedule(schedule, runCheck);
  _running = true;
  console.log(`[scheduler] Started — "${schedule}"`);
}

function stop() {
  if (!_task) { console.log("[scheduler] Not running"); return; }
  _task.destroy();
  _task    = null;
  _running = false;
  console.log("[scheduler] Stopped");
}

function status() {
  return { running: _running, schedule: SCHEDULE(), lastRun: _lastRun, lastError: _lastErr };
}

module.exports = { start, stop, status, runCheck };
