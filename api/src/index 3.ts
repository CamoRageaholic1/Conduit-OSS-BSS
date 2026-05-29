import Fastify from "fastify";
import { Pool } from "pg";
import { Connection, Client } from "@temporalio/client";

import { buildApp } from "./app.js";
import { webhookRoutes } from "./routes/webhooks.js";

const PORT = parseInt(process.env.PORT || "3000", 10);
const DATABASE_URL = process.env.DATABASE_URL!;
const TEMPORAL_ADDRESS = process.env.TEMPORAL_ADDRESS || "temporal:7233";

function requireJwtSecret(): string {
  const v = process.env.JWT_SECRET;
  if (!v || v.length < 32) {
    console.error(
      "JWT_SECRET env var must be set to a >=32 char random string. " +
        "Generate one with: openssl rand -hex 32",
    );
    process.exit(1);
  }
  return v;
}
const JWT_SECRET = requireJwtSecret();

async function main() {
  // Postgres pool -- shared by main app + webhook app.
  const pool = new Pool({ connectionString: DATABASE_URL });
  try {
    const client = await pool.connect();
    const result = await client.query("SELECT NOW()");
    console.log(`Database connected: ${result.rows[0].now}`);
    client.release();
  } catch (err) {
    console.error("Failed to connect to database", err);
    process.exit(1);
  }

  // Temporal client -- shared by main app + webhook app.
  let temporalClient: Client;
  try {
    const connection = await Connection.connect({ address: TEMPORAL_ADDRESS });
    temporalClient = new Client({ connection });
    console.log(`Temporal connected: ${TEMPORAL_ADDRESS}`);
  } catch (err) {
    console.error("Failed to connect to Temporal", err);
    process.exit(1);
  }

  const app = await buildApp({
    db: pool,
    temporal: temporalClient,
    jwtSecret: JWT_SECRET,
  });

  // ── Webhooks (separate Fastify instance, raw body) ─
  // Stripe webhooks need raw body for signature verification, which
  // conflicts with the JSON parser on the main app, so they get their
  // own instance on PORT+1. Fastify v5 rejects passing an existing
  // logger instance via `logger:`, so we just enable default logging
  // here -- the webhook app is low-traffic enough that a separate log
  // stream isn't a real cost.
  const webhookApp = Fastify({
    logger: { level: process.env.NODE_ENV === "production" ? "info" : "debug" },
  });
  webhookApp.decorate("db", pool);
  webhookApp.decorate("temporal", temporalClient);
  await webhookApp.register(webhookRoutes, { prefix: "/webhooks" });
  await webhookApp.listen({ port: PORT + 1, host: "0.0.0.0" });
  app.log.info(`Webhook server listening on :${PORT + 1}`);

  await app.listen({ port: PORT, host: "0.0.0.0" });
  app.log.info(`Conduit API listening on :${PORT}`);
}

main().catch((err) => {
  console.error("Fatal startup error:", err);
  process.exit(1);
});
