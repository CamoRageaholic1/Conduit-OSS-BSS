import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Pool } from "pg";

import {
  authHeader,
  closeTestApp,
  createTestApp,
  createUserDirect,
  loginToken,
  resetDb,
} from "../test-helpers/helpers.js";

const TEST_PASSWORD = "test-pass-9999";

const SQUARE_POLYGON = {
  type: "Polygon" as const,
  coordinates: [
    [
      [-80.0, 35.0],
      [-79.0, 35.0],
      [-79.0, 36.0],
      [-80.0, 36.0],
      [-80.0, 35.0],
    ],
  ],
};

const POINT_INSIDE  = { lat: 35.5, lng: -79.5 };
const POINT_OUTSIDE = { lat: 40.0, lng: -74.0 };

async function seedProduct(db: Pool): Promise<string> {
  const r = await db.query(
    `INSERT INTO product (name, price_cents) VALUES ('Test Product', 5000) RETURNING id`,
  );
  return r.rows[0].id as string;
}

async function seedArea(db: Pool, slug = "test-area"): Promise<string> {
  const r = await db.query(
    `INSERT INTO coverage_area (name, slug, boundary)
     VALUES ('Test Area', $1, ST_GeomFromText('POLYGON((-80 35, -79 35, -79 36, -80 36, -80 35))', 4326))
     RETURNING id`,
    [slug],
  );
  return r.rows[0].id as string;
}

async function seedSubscription(db: Pool, productId: string): Promise<string> {
  const acct = await db.query(
    `INSERT INTO account (account_number, status, account_type) VALUES ('SUB-001', 'active', 'residential') RETURNING id`,
  );
  const r = await db.query(
    `INSERT INTO subscription (account_id, product_id, status) VALUES ($1, $2, 'active') RETURNING id`,
    [acct.rows[0].id, productId],
  );
  return r.rows[0].id as string;
}

describe("coverage-areas", () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let adminToken: string;
  let readToken: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    await createUserDirect(ctx.db, { email: "admin@example.com", password: TEST_PASSWORD, role: "admin" });
    await createUserDirect(ctx.db, { email: "ro@example.com", password: TEST_PASSWORD, role: "read_only" });
    adminToken = await loginToken(ctx.app, "admin@example.com", TEST_PASSWORD);
    readToken  = await loginToken(ctx.app, "ro@example.com", TEST_PASSWORD);
  });

  afterAll(async () => {
    await closeTestApp(ctx.app, ctx.db);
  });

  afterEach(async () => {
    await resetDb(ctx.db);
    await createUserDirect(ctx.db, { email: "admin@example.com", password: TEST_PASSWORD, role: "admin" });
    await createUserDirect(ctx.db, { email: "ro@example.com", password: TEST_PASSWORD, role: "read_only" });
    adminToken = await loginToken(ctx.app, "admin@example.com", TEST_PASSWORD);
    readToken  = await loginToken(ctx.app, "ro@example.com", TEST_PASSWORD);
  });

  it("returns 401 without token on list", async () => {
    const res = await ctx.app.inject({ method: "GET", url: "/api/v1/coverage-areas" });
    expect(res.statusCode).toBe(401);
  });

  it("returns 401 without token on create", async () => {
    const res = await ctx.app.inject({ method: "POST", url: "/api/v1/coverage-areas", payload: {} });
    expect(res.statusCode).toBe(401);
  });

  it("returns 403 for read_only on create", async () => {
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/coverage-areas",
      headers: authHeader(readToken),
      payload: { name: "X", slug: "x", polygon: SQUARE_POLYGON },
    });
    expect(res.statusCode).toBe(403);
  });

  it("returns 403 for read_only on patch", async () => {
    const areaId = await seedArea(ctx.db);
    const res = await ctx.app.inject({
      method: "PATCH",
      url: `/api/v1/coverage-areas/${areaId}`,
      headers: authHeader(readToken),
      payload: { name: "Updated" },
    });
    expect(res.statusCode).toBe(403);
  });

  it("create + fetch round-trip", async () => {
    const create = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/coverage-areas",
      headers: authHeader(adminToken),
      payload: { name: "North District", slug: "north-district", polygon: SQUARE_POLYGON },
    });
    expect(create.statusCode).toBe(201);
    const id = create.json().data.id;

    const get = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/coverage-areas/${id}`,
      headers: authHeader(adminToken),
    });
    expect(get.statusCode).toBe(200);
    const body = get.json().data;
    expect(body.name).toBe("North District");
    expect(body.slug).toBe("north-district");
    expect(Array.isArray(body.products)).toBe(true);
  });

  it("list includes created area with product_count", async () => {
    await seedArea(ctx.db, "list-area");
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/coverage-areas",
      headers: authHeader(adminToken),
    });
    expect(res.statusCode).toBe(200);
    const json = res.json();
    expect(json.data.length).toBeGreaterThanOrEqual(1);
    expect(json.data[0]).toHaveProperty("product_count");
  });

  it("link + unlink product", async () => {
    const areaId = await seedArea(ctx.db, "link-area");
    const productId = await seedProduct(ctx.db);

    const link = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/coverage-areas/${areaId}/products`,
      headers: authHeader(adminToken),
      payload: { product_id: productId, override_price_cents: 4999 },
    });
    expect(link.statusCode).toBe(201);

    const detail = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/coverage-areas/${areaId}`,
      headers: authHeader(adminToken),
    });
    expect(detail.json().data.products).toHaveLength(1);
    expect(detail.json().data.products[0].override_price_cents).toBe(4999);

    const unlink = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/coverage-areas/${areaId}/products/${productId}`,
      headers: authHeader(adminToken),
    });
    expect(unlink.statusCode).toBe(200);

    const detail2 = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/coverage-areas/${areaId}`,
      headers: authHeader(adminToken),
    });
    expect(detail2.json().data.products).toHaveLength(0);
  });

  it("check endpoint returns in_coverage=true for point inside polygon", async () => {
    await seedArea(ctx.db, "check-area");
    const res = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/coverage-areas/check?lat=${POINT_INSIDE.lat}&lng=${POINT_INSIDE.lng}`,
      headers: authHeader(adminToken),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().in_coverage).toBe(true);
    expect(res.json().area_ids).toHaveLength(1);
  });

  it("check endpoint returns in_coverage=false for point outside polygon", async () => {
    await seedArea(ctx.db, "check-area-2");
    const res = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/coverage-areas/check?lat=${POINT_OUTSIDE.lat}&lng=${POINT_OUTSIDE.lng}`,
      headers: authHeader(adminToken),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().in_coverage).toBe(false);
  });

  it("soft delete sets is_active=false", async () => {
    const areaId = await seedArea(ctx.db, "del-area");
    const del = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/coverage-areas/${areaId}`,
      headers: authHeader(adminToken),
    });
    expect(del.statusCode).toBe(200);

    const get = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/coverage-areas/${areaId}`,
      headers: authHeader(adminToken),
    });
    expect(get.json().data.is_active).toBe(false);
  });

  it("hard delete refuses when active subscription references a linked product", async () => {
    const areaId = await seedArea(ctx.db, "hard-del-area");
    const productId = await seedProduct(ctx.db);
    await seedSubscription(ctx.db, productId);

    await ctx.app.inject({
      method: "POST",
      url: `/api/v1/coverage-areas/${areaId}/products`,
      headers: authHeader(adminToken),
      payload: { product_id: productId },
    });

    const del = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/coverage-areas/${areaId}?hard=true`,
      headers: authHeader(adminToken),
    });
    expect(del.statusCode).toBe(422);
  });
});
