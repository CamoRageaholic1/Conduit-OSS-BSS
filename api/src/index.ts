import Fastify from "fastify";
import cors from "@fastify/cors";
import sensible from "@fastify/sensible";
import { Pool } from "pg";
import { Connection, Client } from "@temporalio/client";
import { healthRoutes } from "./routes/health.js";
import { accountRoutes } from "./routes/accounts.js";
import { productRoutes } from "./routes/products.js";
import { subscriptionRoutes } from "./routes/subscriptions.js";
import { invoiceRoutes } from "./routes/invoices.js";
import { paymentMethodRoutes } from "./routes/payment-methods.js";
import { webhookRoutes } from "./routes/webhooks.js";
import { billingRoutes } from "./routes/billing.js";
import { dunningRoutes } from "./routes/dunning.js";
import { orderRoutes } from "./routes/orders.js";

const PORT = parseInt(process.env.PORT || "3000", 10);
const DATABASE_URL = process.env.DATABASE_URL!;
const TEMPORAL_ADDRESS = process.env.TEMPORAL_ADDRESS || "temporal:7233";

async function main() {
  // ── Main API server ─────────────────────────
  const app = Fastify({
    logger: {
      level: process.env.NODE_ENV === "production" ? "info" : "debug",
    },
  });

  await app.register(cors, { origin: true });
  await app.register(sensible);

  // ── Postgres connection pool ─────────────────
  const pool = new Pool({ connectionString: DATABASE_URL });

  try {
    const client = await pool.connect();
    const result = await client.query("SELECT NOW()");
    app.log.info(`Database connected: ${result.rows[0].now}`);
    client.release();
  } catch (err) {
    app.log.error({ err }, "Failed to connect to database");
    process.exit(1);
  }

  // ── Temporal client ──────────────────────────
  let temporalClient: Client;
  try {
    const connection = await Connection.connect({
      address: TEMPORAL_ADDRESS,
    });
    temporalClient = new Client({ connection });
    app.log.info(`Temporal connected: ${TEMPORAL_ADDRESS}`);
  } catch (err) {
    app.log.error({ err }, "Failed to connect to Temporal");
    process.exit(1);
  }

  // ── Decorate app with shared instances ───────
  app.decorate("db", pool);
  app.decorate("temporal", temporalClient);

  // ── Routes ───────────────────────────────────
  await app.register(healthRoutes);
  await app.register(accountRoutes, { prefix: "/api/v1" });
  await app.register(productRoutes, { prefix: "/api/v1" });
  await app.register(subscriptionRoutes, { prefix: "/api/v1" });
  await app.register(invoiceRoutes, { prefix: "/api/v1" });
  await app.register(paymentMethodRoutes, { prefix: "/api/v1" });
  await app.register(billingRoutes, { prefix: "/api/v1" });
  await app.register(dunningRoutes, { prefix: "/api/v1" });
  await app.register(orderRoutes, { prefix: "/api/v1" });

  // ── Webhooks (separate prefix, raw body) ─────
  // Stripe webhooks need raw body for signature verification,
  // so they get their own Fastify instance to avoid conflicting
  // with the JSON parser on the main app.
  const webhookApp = Fastify({
    logger: app.log,
  });
  webhookApp.decorate("db", pool);
  webhookApp.decorate("temporal", temporalClient);
  await webhookApp.register(webhookRoutes, { prefix: "/webhooks" });
  await webhookApp.listen({ port: PORT + 1, host: "0.0.0.0" });
  app.log.info(`Webhook server listening on :${PORT + 1}`);

  // ── Start main API ──────────────────────────
  await app.listen({ port: PORT, host: "0.0.0.0" });
  app.log.info(`Conduit API listening on :${PORT}`);
}

main().catch((err) => {
  console.error("Fatal startup error:", err);
  process.exit(1);
});
