import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import {
  authHeader,
  closeTestApp,
  createTestApp,
  createUserDirect,
  loginToken,
  resetDb,
} from "../test-helpers/helpers.js";

const PASSWORD = "test-password-1234";

describe("discounts", () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;

  beforeAll(async () => { ctx = await createTestApp(); });
  afterAll(async () => { await closeTestApp(ctx.app, ctx.db); });
  afterEach(async () => { await resetDb(ctx.db); });

  async function asOperator(email = "op@example.com") {
    await createUserDirect(ctx.db, { email, password: PASSWORD, role: "operator" });
    return loginToken(ctx.app, email, PASSWORD);
  }

  async function asReadOnly() {
    await createUserDirect(ctx.db, { email: "ro@example.com", password: PASSWORD, role: "read_only" });
    return loginToken(ctx.app, "ro@example.com", PASSWORD);
  }

  it("401 without token", async () => {
    const res = await ctx.app.inject({ method: "GET", url: "/api/v1/discounts" });
    expect(res.statusCode).toBe(401);
  });

  it("read_only can list but cannot create", async () => {
    const token = await asReadOnly();
    const list = await ctx.app.inject({
      method: "GET", url: "/api/v1/discounts", headers: authHeader(token),
    });
    expect(list.statusCode).toBe(200);

    const create = await ctx.app.inject({
      method: "POST", url: "/api/v1/discounts",
      headers: authHeader(token),
      payload: { name: "PROMO10", discount_type: "percentage", value: 10 },
    });
    expect(create.statusCode).toBe(403);
  });

  it("create + fetch round-trip", async () => {
    const token = await asOperator();
    const created = await ctx.app.inject({
      method: "POST", url: "/api/v1/discounts",
      headers: authHeader(token),
      payload: { name: "Summer Deal", discount_type: "percentage", value: 15, max_months: 3 },
    });
    expect(created.statusCode).toBe(201);
    const disc = created.json<{ data: { id: string; name: string; value: number } }>().data;
    expect(disc.name).toBe("Summer Deal");
    expect(Number(disc.value)).toBe(15);

    const fetched = await ctx.app.inject({
      method: "GET", url: `/api/v1/discounts/${disc.id}`, headers: authHeader(token),
    });
    expect(fetched.statusCode).toBe(200);
  });

  it("delete blocked when referenced by subscriptions", async () => {
    const token = await asOperator();
    const created = await ctx.app.inject({
      method: "POST", url: "/api/v1/discounts",
      headers: authHeader(token),
      payload: { name: "Legacy Promo", discount_type: "fixed_cents", value: 500 },
    });
    const discId = created.json<{ data: { id: string } }>().data.id;

    // Seed a subscription referencing this discount
    const locR = await ctx.db.query(
      "INSERT INTO service_location (address_line1, city, state, zip) VALUES ('1 Main St', 'Portland', 'ME', '04101') RETURNING id",
    );
    const locId = locR.rows[0].id;
    const acctR = await ctx.db.query(
      "INSERT INTO account (account_number, status, account_type) VALUES ('D-001', 'active', 'residential') RETURNING id",
    );
    const acctId = acctR.rows[0].id;
    const prodR = await ctx.db.query(
      "INSERT INTO product (name, price_cents, is_active) VALUES ('Fiber 100', 4999, true) RETURNING id",
    );
    await ctx.db.query(
      "INSERT INTO subscription (account_id, product_id, service_location_id, status, discount_id) VALUES ($1, $2, $3, 'active', $4)",
      [acctId, prodR.rows[0].id, locId, discId],
    );

    const del = await ctx.app.inject({
      method: "DELETE", url: `/api/v1/discounts/${discId}`, headers: authHeader(token),
    });
    expect(del.statusCode).toBe(409);
  });
});
