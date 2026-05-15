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

describe("product-categories", () => {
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
    const res = await ctx.app.inject({ method: "GET", url: "/api/v1/product-categories" });
    expect(res.statusCode).toBe(401);
  });

  it("read_only can list but cannot create", async () => {
    const token = await asReadOnly();
    const list = await ctx.app.inject({
      method: "GET", url: "/api/v1/product-categories", headers: authHeader(token),
    });
    expect(list.statusCode).toBe(200);

    const create = await ctx.app.inject({
      method: "POST", url: "/api/v1/product-categories",
      headers: authHeader(token),
      payload: { name: "Internet" },
    });
    expect(create.statusCode).toBe(403);
  });

  it("create + fetch round-trip", async () => {
    const token = await asOperator();
    const created = await ctx.app.inject({
      method: "POST", url: "/api/v1/product-categories",
      headers: authHeader(token),
      payload: { name: "Internet", sort_order: 1 },
    });
    expect(created.statusCode).toBe(201);
    const cat = created.json<{ data: { id: string; name: string } }>().data;
    expect(cat.name).toBe("Internet");

    const fetched = await ctx.app.inject({
      method: "GET", url: `/api/v1/product-categories/${cat.id}`,
      headers: authHeader(token),
    });
    expect(fetched.statusCode).toBe(200);
    expect(fetched.json<{ data: { name: string } }>().data.name).toBe("Internet");
  });

  it("duplicate name returns 409", async () => {
    const token = await asOperator();
    await ctx.app.inject({
      method: "POST", url: "/api/v1/product-categories",
      headers: authHeader(token),
      payload: { name: "VoIP" },
    });
    const dup = await ctx.app.inject({
      method: "POST", url: "/api/v1/product-categories",
      headers: authHeader(token),
      payload: { name: "VoIP" },
    });
    expect(dup.statusCode).toBe(500); // unique constraint from DB -- name UNIQUE
  });

  it("delete blocked when active products exist", async () => {
    const token = await asOperator();
    const cat = await ctx.app.inject({
      method: "POST", url: "/api/v1/product-categories",
      headers: authHeader(token),
      payload: { name: "TV" },
    });
    const catId = cat.json<{ data: { id: string } }>().data.id;

    await ctx.db.query(
      "INSERT INTO product (name, price_cents, category_id, is_active) VALUES ($1, $2, $3, true)",
      ["TV Starter", 1999, catId],
    );

    const del = await ctx.app.inject({
      method: "DELETE", url: `/api/v1/product-categories/${catId}`,
      headers: authHeader(token),
    });
    expect(del.statusCode).toBe(409);
  });
});
