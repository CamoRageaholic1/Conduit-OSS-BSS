/**
 * Shared per-test helpers for the API test suite.
 *
 * - createTestApp() builds a Fastify instance against the real
 *   Postgres DB plus a stub Temporal client. Use app.inject() to
 *   exercise routes without listening on a port.
 * - resetDb() truncates the test-relevant tables between tests so each
 *   case starts from a known-empty state. Same pattern as workers
 *   conftest.py's reset_billing_tables fixture.
 * - createUserDirect() inserts a user via the same auth service the
 *   create-user CLI uses; loginToken() exchanges credentials for a JWT.
 * - All helpers use `unknown` for the stub Temporal client -- tests
 *   that don't touch workflow code never invoke it, and the routes
 *   that do can spy on it explicitly.
 */

import { Pool } from "pg";
import type { FastifyInstance } from "fastify";

import { buildApp } from "../app.js";
import { hashPassword, type Role } from "../services/auth.js";
import { hashPassword as hashCustomerPassword } from "../services/customer-auth.js";

const DATABASE_URL =
  process.env.DATABASE_URL ??
  "postgresql://conduit:conduit@localhost:5432/conduit";
const JWT_SECRET =
  process.env.JWT_SECRET ?? "0".repeat(64); // 64-char dev-only default

// Minimal stub of @temporalio/client.Client. Routes that actually need
// to start/signal workflows can override this with a vi.fn() per test.
function stubTemporal() {
  return {
    workflow: {
      start: async () => ({ firstExecutionRunId: "stub-run" }),
      getHandle: () => ({
        signal: async () => undefined,
        terminate: async () => undefined,
      }),
    },
    schedule: {
      create: async () => undefined,
      getHandle: () => ({ update: async () => undefined }),
    },
  };
}

export async function createTestApp(
  overrides: { temporal?: unknown } = {},
): Promise<{ app: FastifyInstance; db: Pool }> {
  const db = new Pool({ connectionString: DATABASE_URL });
  const app = await buildApp({
    db,
    temporal: overrides.temporal ?? stubTemporal(),
    jwtSecret: JWT_SECRET,
    logger: false,
  });
  return { app, db };
}

export async function closeTestApp(
  app: FastifyInstance,
  db: Pool,
): Promise<void> {
  await app.close();
  await db.end();
}

export async function resetDb(db: Pool): Promise<void> {
  await db.query(`
    TRUNCATE
      kb_article_tag,
      kb_article,
      webhook_delivery,
      webhook_subscription,
      api_key,
      customer_user,
      technician_schedule_exception,
      technician_schedule,
      dispatch_assignment,
      technician,
      product_coverage,
      coverage_area,
      bundle_product,
      bundle,
      discount,
      fee,
      product_category,
      ticket_comment,
      ticket,
      transaction,
      invoice_line,
      invoice,
      dunning_run,
      provisioning_run,
      account_credit,
      billing_run,
      communication_send,
      communication_template,
      communication,
      activity,
      subscription,
      payment_method,
      contact,
      account,
      service_location,
      property,
      app_user,
      org_settings
    RESTART IDENTITY CASCADE
  `);
  // Re-seed the singleton so each test sees default settings values.
  await db.query(`INSERT INTO org_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING`);
}

export async function createUserDirect(
  db: Pool,
  opts: { email: string; password: string; role?: Role; name?: string },
): Promise<string> {
  const hash = await hashPassword(opts.password);
  const r = await db.query(
    `INSERT INTO app_user (email, password_hash, display_name, role)
     VALUES ($1, $2, $3, $4)
     RETURNING id`,
    [opts.email.toLowerCase(), hash, opts.name ?? null, opts.role ?? "admin"],
  );
  return r.rows[0].id;
}

export async function loginToken(
  app: FastifyInstance,
  email: string,
  password: string,
): Promise<string> {
  const res = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { email, password },
  });
  if (res.statusCode !== 200) {
    throw new Error(`Login failed: ${res.statusCode} ${res.body}`);
  }
  const body = res.json() as { data: { token: string } };
  return body.data.token;
}

export function authHeader(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}` };
}

export async function createCustomerUserDirect(
  db: Pool,
  opts: { account_id: string; email: string; password: string },
): Promise<string> {
  const hash = await hashCustomerPassword(opts.password);
  const r = await db.query(
    `INSERT INTO customer_user (account_id, email, password_hash)
     VALUES ($1, $2, $3)
     RETURNING id`,
    [opts.account_id, opts.email.toLowerCase(), hash],
  );
  return r.rows[0].id as string;
}

export async function customerLoginToken(
  app: FastifyInstance,
  email: string,
  password: string,
): Promise<string> {
  const res = await app.inject({
    method: "POST",
    url: "/api/v1/customer/login",
    payload: { email, password },
  });
  if (res.statusCode !== 200) {
    throw new Error(`Customer login failed: ${res.statusCode} ${res.body}`);
  }
  const body = res.json() as { data: { token: string } };
  return body.data.token;
}
