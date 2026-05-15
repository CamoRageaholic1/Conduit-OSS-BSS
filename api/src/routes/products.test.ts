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

describe("products", () => {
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
    const res = await ctx.app.inject({ method: "GET", url: "/api/v1/products" });
    expect(res.statusCode).toBe(401);
  });

  it("read_only can list but cannot create", async () => {
    const token = await asReadOnly();
    const list = await ctx.app.inject({
      method: "GET", url: "/api/v1/products", headers: authHeader(token),
    });
    expect(list.statusCode).toBe(200);

    const create = await ctx.app.inject({
      method: "POST", url: "/api/v1/products",
      headers: authHeader(token),
      payload: { name: "Fiber 100", price_cents: 4999 },
    });
    expect(create.statusCode).toBe(403);
  });

  it("create + fetch round-trip", async () => {
    const token = await asOperator();
    const created = await ctx.app.inject({
      method: "POST", url: "/api/v1/products",
      headers: authHeader(token),
      payload: { name: "Fiber 100", price_cents: 4999, billing_period: "monthly" },
    });
    expect(created.statusCode).toBe(201);
    const product = created.json<{ data: { id: string; name: string } }>().data;
    expect(product.name).toBe("Fiber 100");

    const fetched = await ctx.app.inject({
      method: "GET", url: `/api/v1/products/${product.id}`, headers: authHeader(token),
    });
    expect(fetched.statusCode).toBe(200);
    expect(fetched.json<{ data: { name: string } }>().data.name).toBe("Fiber 100");
  });

  it("soft delete sets is_active=false", async () => {
    const token = await asOperator();
    const created = await ctx.app.inject({
      method: "POST", url: "/api/v1/products",
      headers: authHeader(token),
      payload: { name: "Old Product", price_cents: 1000 },
    });
    const id = created.json<{ data: { id: string } }>().data.id;

    const del = await ctx.app.inject({
      method: "DELETE", url: `/api/v1/products/${id}`, headers: authHeader(token),
    });
    expect(del.statusCode).toBe(200);

    const fetched = await ctx.app.inject({
      method: "GET", url: `/api/v1/products/${id}`, headers: authHeader(token),
    });
    expect(fetched.json<{ data: { is_active: boolean } }>().data.is_active).toBe(false);
  });

  it("patch updates fields", async () => {
    const token = await asOperator();
    const created = await ctx.app.inject({
      method: "POST", url: "/api/v1/products",
      headers: authHeader(token),
      payload: { name: "Fiber 100", price_cents: 4999 },
    });
    const id = created.json<{ data: { id: string } }>().data.id;

    const patched = await ctx.app.inject({
      method: "PATCH", url: `/api/v1/products/${id}`,
      headers: authHeader(token),
      payload: { price_cents: 5999, is_active: false },
    });
    expect(patched.statusCode).toBe(200);
    const row = patched.json<{ data: { price_cents: number; is_active: boolean } }>().data;
    expect(row.price_cents).toBe(5999);
    expect(row.is_active).toBe(false);
  });
});
