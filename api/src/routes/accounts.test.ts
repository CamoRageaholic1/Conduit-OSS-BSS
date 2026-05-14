/**
 * Account lifecycle + RBAC tests.
 *
 * These exercise the operator-essential paths: suspend, reactivate,
 * cancel, credit issuance, and the role guards that gate them. They
 * also verify the audit-log actor is recorded as the JWT email, not
 * the placeholder 'operator' string we replaced in pass 4.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import {
  authHeader,
  closeTestApp,
  createTestApp,
  createUserDirect,
  loginToken,
  resetDb,
} from "../test-helpers/helpers.js";

const TEST_PASSWORD = "test-password-1234";

async function seedAccount(
  db: import("pg").Pool,
  number = "TEST-001",
): Promise<string> {
  const r = await db.query(
    `INSERT INTO account (account_number, status, account_type, billing_day)
     VALUES ($1, 'active', 'residential', 15)
     RETURNING id`,
    [number],
  );
  return r.rows[0].id;
}

describe("accounts: lifecycle + RBAC", () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => {
    await closeTestApp(ctx.app, ctx.db);
  });
  afterEach(async () => {
    await resetDb(ctx.db);
  });

  it("all protected GETs 401 without a token", async () => {
    const accountId = await seedAccount(ctx.db);
    const res = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/accounts/${accountId}`,
    });
    expect(res.statusCode).toBe(401);
  });

  it("operator can suspend an active account; audit logs the operator email", async () => {
    await createUserDirect(ctx.db, {
      email: "op@example.com",
      password: TEST_PASSWORD,
      role: "operator",
    });
    const token = await loginToken(ctx.app, "op@example.com", TEST_PASSWORD);
    const accountId = await seedAccount(ctx.db);

    const res = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/accounts/${accountId}/suspend`,
      headers: authHeader(token),
      payload: { reason: "non-payment" },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { data: { status: string } };
    expect(body.data.status).toBe("suspended");

    // Check the audit row got the real actor.
    const activity = await ctx.db.query(
      `SELECT actor, action FROM activity
        WHERE account_id = $1 AND action = 'suspend'`,
      [accountId],
    );
    expect(activity.rowCount).toBe(1);
    expect(activity.rows[0].actor).toBe("op@example.com");
  });

  it("read_only user cannot suspend an account", async () => {
    await createUserDirect(ctx.db, {
      email: "ro@example.com",
      password: TEST_PASSWORD,
      role: "read_only",
    });
    const token = await loginToken(ctx.app, "ro@example.com", TEST_PASSWORD);
    const accountId = await seedAccount(ctx.db);

    const res = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/accounts/${accountId}/suspend`,
      headers: authHeader(token),
      payload: {},
    });
    expect(res.statusCode).toBe(403);
  });

  it("operator CANNOT cancel an account (admin-only)", async () => {
    await createUserDirect(ctx.db, {
      email: "op2@example.com",
      password: TEST_PASSWORD,
      role: "operator",
    });
    const token = await loginToken(ctx.app, "op2@example.com", TEST_PASSWORD);
    const accountId = await seedAccount(ctx.db);

    const res = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/accounts/${accountId}/cancel`,
      headers: authHeader(token),
      payload: {},
    });
    expect(res.statusCode).toBe(403);
  });

  it("admin CAN cancel an account; cascades to subscriptions", async () => {
    await createUserDirect(ctx.db, {
      email: "admin@example.com",
      password: TEST_PASSWORD,
      role: "admin",
    });
    const token = await loginToken(ctx.app, "admin@example.com", TEST_PASSWORD);
    const accountId = await seedAccount(ctx.db);

    // Seed a product + active subscription.
    const product = await ctx.db.query(
      `INSERT INTO product (name, price_cents, billing_period, is_active)
       VALUES ('Test', 1000, 'monthly', true) RETURNING id`,
    );
    await ctx.db.query(
      `INSERT INTO subscription
           (account_id, product_id, quantity, status, started_at)
       VALUES ($1, $2, 1, 'active', now())`,
      [accountId, product.rows[0].id],
    );

    const res = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/accounts/${accountId}/cancel`,
      headers: authHeader(token),
      payload: { reason: "customer requested" },
    });
    expect(res.statusCode).toBe(200);

    const subs = await ctx.db.query(
      `SELECT status FROM subscription WHERE account_id = $1`,
      [accountId],
    );
    expect(subs.rows[0].status).toBe("cancelled");
  });

  it("issuing a credit requires amount_cents > 0", async () => {
    await createUserDirect(ctx.db, {
      email: "credit@example.com",
      password: TEST_PASSWORD,
      role: "operator",
    });
    const token = await loginToken(ctx.app, "credit@example.com", TEST_PASSWORD);
    const accountId = await seedAccount(ctx.db);

    // Schema should reject 0 and missing.
    const r1 = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/accounts/${accountId}/credits`,
      headers: authHeader(token),
      payload: { amount_cents: 0 },
    });
    expect(r1.statusCode).toBe(400);

    const r2 = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/accounts/${accountId}/credits`,
      headers: authHeader(token),
      payload: {},
    });
    expect(r2.statusCode).toBe(400);
  });

  it("issuing a credit creates account_credit + activity log entries", async () => {
    await createUserDirect(ctx.db, {
      email: "gw@example.com",
      password: TEST_PASSWORD,
      role: "operator",
      name: "Goodwill Op",
    });
    const token = await loginToken(ctx.app, "gw@example.com", TEST_PASSWORD);
    const accountId = await seedAccount(ctx.db);

    const res = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/accounts/${accountId}/credits`,
      headers: authHeader(token),
      payload: {
        amount_cents: 2500,
        reason: "goodwill",
        description: "Outage credit",
      },
    });
    expect(res.statusCode).toBe(201);

    const credits = await ctx.db.query(
      `SELECT amount_cents, reason, status FROM account_credit
        WHERE account_id = $1`,
      [accountId],
    );
    expect(credits.rowCount).toBe(1);
    expect(credits.rows[0].amount_cents).toBe("2500"); // BIGINT
    expect(credits.rows[0].reason).toBe("goodwill");
    expect(credits.rows[0].status).toBe("pending");

    const activity = await ctx.db.query(
      `SELECT actor, action FROM activity
        WHERE account_id = $1 AND action = 'issue_credit'`,
      [accountId],
    );
    expect(activity.rows[0].actor).toBe("gw@example.com");
  });

  it("GET /accounts/:id/activity returns the audit trail newest-first", async () => {
    await createUserDirect(ctx.db, {
      email: "view@example.com",
      password: TEST_PASSWORD,
      role: "operator",
    });
    const token = await loginToken(ctx.app, "view@example.com", TEST_PASSWORD);
    const accountId = await seedAccount(ctx.db);

    // Generate a couple of audit rows via real API calls.
    await ctx.app.inject({
      method: "POST",
      url: `/api/v1/accounts/${accountId}/credits`,
      headers: authHeader(token),
      payload: { amount_cents: 100, reason: "goodwill" },
    });
    await ctx.app.inject({
      method: "POST",
      url: `/api/v1/accounts/${accountId}/suspend`,
      headers: authHeader(token),
      payload: { reason: "test" },
    });

    const res = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/accounts/${accountId}/activity`,
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { data: { action: string }[] };
    expect(body.data.length).toBe(2);
    // Newest first -- suspend was the second call.
    expect(body.data[0].action).toBe("suspend");
    expect(body.data[1].action).toBe("issue_credit");
  });
});
