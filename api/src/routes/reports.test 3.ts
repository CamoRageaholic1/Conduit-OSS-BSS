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

describe("reports", () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let token: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    await createUserDirect(ctx.db, {
      email: "reporter@example.com",
      password: PASSWORD,
      role: "read_only",
    });
    token = await loginToken(ctx.app, "reporter@example.com", PASSWORD);
  });

  afterAll(async () => {
    await closeTestApp(ctx.app, ctx.db);
  });

  afterEach(async () => {
    await resetDb(ctx.db);
    await createUserDirect(ctx.db, {
      email: "reporter@example.com",
      password: PASSWORD,
      role: "read_only",
    });
    token = await loginToken(ctx.app, "reporter@example.com", PASSWORD);
  });

  it("401 without token on GET /reports", async () => {
    const res = await ctx.app.inject({ method: "GET", url: "/api/v1/reports" });
    expect(res.statusCode).toBe(401);
  });

  it("401 without token on GET /reports/monthly-pnl", async () => {
    const res = await ctx.app.inject({ method: "GET", url: "/api/v1/reports/monthly-pnl?year=2026&month=5" });
    expect(res.statusCode).toBe(401);
  });

  it("GET /reports returns static index list", async () => {
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/reports",
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { data: unknown[] };
    expect(Array.isArray(body.data)).toBe(true);
    expect(body.data.length).toBeGreaterThan(0);
    const names = (body.data as { name: string }[]).map((r) => r.name);
    expect(names).toContain("monthly-pnl");
    expect(names).toContain("ar-aging");
    expect(names).toContain("dunning-conversion");
  });

  it("GET /reports/monthly-pnl returns metadata + rows", async () => {
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/reports/monthly-pnl?year=2026&month=5",
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { metadata: Record<string, unknown>; rows: unknown[] };
    expect(body.metadata).toHaveProperty("generated_at");
    expect(body.metadata.year).toBe(2026);
    expect(body.metadata.month).toBe(5);
    expect(Array.isArray(body.rows)).toBe(true);
    expect(body.rows).toHaveLength(1);
    const row = body.rows[0] as Record<string, unknown>;
    expect(row).toHaveProperty("revenue_cents");
    expect(row).toHaveProperty("net_revenue_cents");
    expect(row).toHaveProperty("dunning_loss_cents");
  });

  it("GET /reports/monthly-pnl.csv returns correct content-type and disposition", async () => {
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/reports/monthly-pnl.csv?year=2026&month=5",
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("text/csv");
    expect(res.headers["content-disposition"]).toContain("attachment");
    expect(res.headers["content-disposition"]).toContain("monthly-pnl");
    expect(res.headers["content-disposition"]).toContain(".csv");
  });

  it("GET /reports/ar-aging returns metadata + rows", async () => {
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/reports/ar-aging?as_of=2026-05-15",
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { metadata: Record<string, unknown>; rows: unknown[] };
    expect(body.metadata).toHaveProperty("as_of");
    expect(Array.isArray(body.rows)).toBe(true);
  });

  it("GET /reports/dunning-conversion returns per-month rows", async () => {
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/reports/dunning-conversion?from=2026-01-01&to=2026-05-01",
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { metadata: Record<string, unknown>; rows: unknown[] };
    expect(Array.isArray(body.rows)).toBe(true);
    expect(body.metadata).toHaveProperty("from");
    expect(body.metadata).toHaveProperty("to");
  });

  it("GET /reports/days-to-activate returns rows and summary", async () => {
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/reports/days-to-activate?from=2026-01-01&to=2026-05-15",
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { metadata: unknown; rows: unknown[]; summary: Record<string, unknown> };
    expect(Array.isArray(body.rows)).toBe(true);
    expect(body.summary).toHaveProperty("avg_days");
    expect(body.summary).toHaveProperty("median_days");
    expect(body.summary).toHaveProperty("p95_days");
  });

  it("GET /reports/dispatch-by-tech returns metadata + rows", async () => {
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/reports/dispatch-by-tech?from=2026-01-01&to=2026-05-15",
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { metadata: unknown; rows: unknown[] };
    expect(Array.isArray(body.rows)).toBe(true);
  });

  it("GET /reports/dunning-conversion.csv returns text/csv", async () => {
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/reports/dunning-conversion.csv?from=2026-01-01&to=2026-06-01",
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("text/csv");
    expect(res.headers["content-disposition"]).toContain("dunning-conversion");
  });

  it("invalid date on monthly-pnl returns 400", async () => {
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/reports/monthly-pnl?year=2026&month=13",
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(400);
  });

  it("missing required param on ar-aging returns 400", async () => {
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/reports/ar-aging",
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(400);
  });
});
