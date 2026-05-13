import Fastify from "fastify";
import cors from "@fastify/cors";
import sensible from "@fastify/sensible";
import { Pool } from "pg";
import { Connection, Client } from "@temporalio/client";
import { healthRoutes } from "./routes/health.js";
import { accountRoutes } from "./routes/accounts.js";

const PORT = parseInt(process.env.PORT || "3000", 10);
const DATABASE_URL = process.env.DATABASE_URL!;
const TEMPORAL_ADDRESS = process.env.TEMPORAL_ADDRESS || "temporal:7233";

async function main() {
  const app = Fastify({
    logger: {
      level: process.env.NODE_ENV === "production" ? "info" : "debug",
    },
  });

  // Plugins
  await app.register(cors, { origin: true });
  await app.register(sensible);

  // Postgres connection pool
  const pool = new Pool({ connectionString: DATABASE_URL });

  try {
    const client = await pool.connect();
    const result = await client.query("SELECT NOW()");
    app.log.info(`Database connected: ${result.rows[0].now}`);
    client.release();
  } catch (err) {
    app.log.error("Failed to connect to database", err);
    process.exit(1);
  }

  // Temporal client
  let temporalClient: Client;
  try {
    const connection = await Connection.connect({
      address: TEMPORAL_ADDRESS,
    });
    temporalClient = new Client({ connection });
    app.log.info(`Temporal connected: ${TEMPORAL_ADDRESS}`);
  } catch (err) {
    app.log.error("Failed to connect to Temporal", err);
    process.exit(1);
  }

  // Decorate app with shared instances
  app.decorate("db", pool);
  app.decorate("temporal", temporalClient);

  // Routes
  await app.register(healthRoutes);
  await app.register(accountRoutes, { prefix: "/api/v1" });

  // Start
  await app.listen({ port: PORT, host: "0.0.0.0" });
  app.log.info(`Conduit API listening on :${PORT}`);
}

main().catch((err) => {
  console.error("Fatal startup error:", err);
  process.exit(1);
});
