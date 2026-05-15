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

describe("bundles", () => {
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

  async function seedProduct(name = "Fiber 100") {
    const r = await ctx.db.query(
      "INSERT INTO product (name, price_cents, is_active) VALUES ($1, $2, true) RETURNING id",
      [name, 4999],
    );
    return r.rows[0].id as string;
  }

  it("401 without token", async () => {
    const res = await ctx.app.inject({ method: "GET", url: "/api/v1/bundles" });
    expect(res.statusCode).toBe(401);
  });

  it("read_only can list but cannot create", async () => {
    const token = await asReadOnly();
    const list = await ctx.app.inject({
      method: "GET", url: "/api/v1/bundles", headers: authHeader(token),
    });
    expect(list.statusCode).toBe(200);

    const create = await ctx.app.inject({
      method: "POST", url: "/api/v1/bundles",
      headers: authHeader(token),
      payload: { name: "Starter Bundle" },
    });
    expect(create.statusCode).toBe(403);
  });

  it("create + fetch round-trip with embedded products", async () => {
    const token = await asOperator();
    const productId = await seedProduct();

    const created = await ctx.app.inject({
      method: "POST", url: "/api/v1/bundles",
      headers: authHeader(token),
      payload: { name: "Starter Bundle", discount_pct: 10 },
    });
    expect(created.statusCode).toBe(201);
    const bundle = created.json<{ data: { id: string } }>().data;

    await ctx.app.inject({
      method: "POST", url: `/api/v1/bundles/${bundle.id}/products`,
      headers: authHeader(token),
      payload: { product_id: productId },
    });

    const fetched = await ctx.app.inject({
      method: "GET", url: `/api/v1/bundles/${bundle.id}`, headers: authHeader(token),
    });
    expect(fetched.statusCode).toBe(200);
    const data = fetched.json<{ data: { products: unknown[] } }>().data;
    expect(data.products).toHaveLength(1);
  });

  it("duplicate bundle product returns 409", async () => {
    const token = await asOperator();
    const productId = await seedProduct("Fiber 200");

    const created = await ctx.app.inject({
      method: "POST", url: "/api/v1/bundles",
      headers: authHeader(token),
      payload: { name: "Dup Bundle" },
    });
    const bundleId = created.json<{ data: { id: string } }>().data.id;

    await ctx.app.inject({
      method: "POST", url: `/api/v1/bundles/${bundleId}/products`,
      headers: authHeader(token),
      payload: { product_id: productId },
    });
    const dup = await ctx.app.inject({
      method: "POST", url: `/api/v1/bundles/${bundleId}/products`,
      headers: authHeader(token),
      payload: { product_id: productId },
    });
    expect(dup.statusCode).toBe(409);
  });

  it("remove product from bundle", async () => {
    const token = await asOperator();
    const productId = await seedProduct("Fiber 300");

    const created = await ctx.app.inject({
      method: "POST", url: "/api/v1/bundles",
      headers: authHeader(token),
      payload: { name: "Remove Test Bundle" },
    });
    const bundleId = created.json<{ data: { id: string } }>().data.id;

    await ctx.app.inject({
      method: "POST", url: `/api/v1/bundles/${bundleId}/products`,
      headers: authHeader(token),
      payload: { product_id: productId },
    });

    const del = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/bundles/${bundleId}/products/${productId}`,
      headers: authHeader(token),
    });
    expect(del.statusCode).toBe(200);
  });
});
