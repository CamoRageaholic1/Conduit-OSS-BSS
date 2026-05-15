import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import {
  authHeader,
  closeTestApp,
  createCustomerUserDirect,
  createTestApp,
  customerLoginToken,
  resetDb,
} from "../test-helpers/helpers.js";

const PASSWORD = "Test-password-12";

describe("customer auth routes", () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;

  beforeAll(async () => { ctx = await createTestApp(); });
  afterAll(async () => { await closeTestApp(ctx.app, ctx.db); });
  afterEach(async () => { await resetDb(ctx.db); });

  async function makeAccount(num = "ACC-C-001"): Promise<string> {
    const r = await ctx.db.query(
      `INSERT INTO account (account_number, account_type)
       VALUES ($1, 'residential') RETURNING id`,
      [num],
    );
    return r.rows[0].id;
  }

  it("POST /customer/login 200 on valid creds", async () => {
    const accountId = await makeAccount();
    await createCustomerUserDirect(ctx.db, {
      account_id: accountId,
      email: "happy@example.com",
      password: PASSWORD,
    });

    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/customer/login",
      payload: { email: "happy@example.com", password: PASSWORD },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ data: { token: string; customer: { account_id: string } } }>();
    expect(body.data.token).toMatch(/^eyJ/);
    expect(body.data.customer.account_id).toBe(accountId);
  });

  it("POST /customer/login 401 on bad password", async () => {
    const accountId = await makeAccount("ACC-C-002");
    await createCustomerUserDirect(ctx.db, {
      account_id: accountId,
      email: "sad@example.com",
      password: PASSWORD,
    });

    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/customer/login",
      payload: { email: "sad@example.com", password: "wrong" },
    });
    expect(res.statusCode).toBe(401);
  });

  it("POST /customer/login 401 on unknown email", async () => {
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/customer/login",
      payload: { email: "nobody@example.com", password: PASSWORD },
    });
    expect(res.statusCode).toBe(401);
  });

  it("GET /customer/me 401 without token", async () => {
    const res = await ctx.app.inject({ method: "GET", url: "/api/v1/customer/me" });
    expect(res.statusCode).toBe(401);
  });

  it("GET /customer/me returns profile for valid customer token", async () => {
    const accountId = await makeAccount("ACC-C-003");
    await createCustomerUserDirect(ctx.db, {
      account_id: accountId,
      email: "me@example.com",
      password: PASSWORD,
    });
    const token = await customerLoginToken(ctx.app, "me@example.com", PASSWORD);

    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/customer/me",
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ data: { email: string; account_id: string } }>();
    expect(body.data.email).toBe("me@example.com");
    expect(body.data.account_id).toBe(accountId);
  });

  it("POST /customer/change-password succeeds then old password rejected", async () => {
    const accountId = await makeAccount("ACC-C-004");
    await createCustomerUserDirect(ctx.db, {
      account_id: accountId,
      email: "chpw@example.com",
      password: PASSWORD,
    });
    const token = await customerLoginToken(ctx.app, "chpw@example.com", PASSWORD);

    const change = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/customer/change-password",
      headers: authHeader(token),
      payload: { current_password: PASSWORD, new_password: "NewSecure-pw-99" },
    });
    expect(change.statusCode).toBe(204);

    // Old password no longer works
    const retry = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/customer/login",
      payload: { email: "chpw@example.com", password: PASSWORD },
    });
    expect(retry.statusCode).toBe(401);
  });

  it("POST /customer/request-password-reset always 204", async () => {
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/customer/request-password-reset",
      payload: { email: "notreal@example.com" },
    });
    expect(res.statusCode).toBe(204);
  });

  it("POST /customer/reset-password succeeds with valid token", async () => {
    const accountId = await makeAccount("ACC-C-005");
    const userId = await createCustomerUserDirect(ctx.db, {
      account_id: accountId,
      email: "reset@example.com",
      password: PASSWORD,
    });

    const token = "abc123resettoken";
    await ctx.db.query(
      `UPDATE customer_user
          SET password_reset_token = $1,
              password_reset_token_expires = now() + interval '1 hour'
        WHERE id = $2`,
      [token, userId],
    );

    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/customer/reset-password",
      payload: { token, new_password: "BrandNew-pw-77" },
    });
    expect(res.statusCode).toBe(204);

    // New password works
    const login = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/customer/login",
      payload: { email: "reset@example.com", password: "BrandNew-pw-77" },
    });
    expect(login.statusCode).toBe(200);
  });

  it("POST /customer/reset-password 401 on invalid token", async () => {
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/customer/reset-password",
      payload: { token: "no-such-token", new_password: "Anything-1234" },
    });
    expect(res.statusCode).toBe(401);
  });
});
