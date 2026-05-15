import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import {
  authHeader,
  closeTestApp,
  createCustomerUserDirect,
  createTestApp,
  createUserDirect,
  customerLoginToken,
  resetDb,
} from "../test-helpers/helpers.js";

const PASSWORD = "test-password-1234";

describe("customer-auth service", () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;

  beforeAll(async () => { ctx = await createTestApp(); });
  afterAll(async () => { await closeTestApp(ctx.app, ctx.db); });
  afterEach(async () => { await resetDb(ctx.db); });

  async function makeAccount(): Promise<string> {
    const r = await ctx.db.query(
      `INSERT INTO account (account_number, account_type)
       VALUES ('ACC-TEST-001', 'residential') RETURNING id`,
    );
    return r.rows[0].id;
  }

  it("issues a customer token on valid login", async () => {
    const accountId = await makeAccount();
    await createCustomerUserDirect(ctx.db, {
      account_id: accountId,
      email: "cust@example.com",
      password: PASSWORD,
    });

    const token = await customerLoginToken(ctx.app, "cust@example.com", PASSWORD);
    expect(token).toMatch(/^eyJ/);
  });

  it("verifies customer token carries role=customer", async () => {
    const accountId = await makeAccount();
    await createCustomerUserDirect(ctx.db, {
      account_id: accountId,
      email: "cust2@example.com",
      password: PASSWORD,
    });
    const token = await customerLoginToken(ctx.app, "cust2@example.com", PASSWORD);
    const payload = ctx.app.jwt.decode(token) as any;
    expect(payload.role).toBe("customer");
    expect(payload.account_id).toBe(accountId);
  });

  it("rejects an expired / invalid token", async () => {
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/customer/me",
      headers: authHeader("not-a-valid-jwt"),
    });
    expect(res.statusCode).toBe(401);
  });

  it("operator token rejected on customer route", async () => {
    await createUserDirect(ctx.db, { email: "op@example.com", password: PASSWORD, role: "operator" });
    const opRes = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: "op@example.com", password: PASSWORD },
    });
    const opToken = opRes.json<{ data: { token: string } }>().data.token;

    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/customer/me",
      headers: authHeader(opToken),
    });
    expect(res.statusCode).toBe(403);
  });
});
