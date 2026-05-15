/**
 * Analytics API tests.
 *
 * Covers:
 *   - 401 without token
 *   - GET /analytics/kpis returns expected shape with all keys
 *   - GET /analytics/trends returns mrr_trend + ticket_volume_trend arrays
 *   - ?days query param is honoured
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

const PASSWORD = "test-password-1234";

describe("analytics", () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let token: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    await createUserDirect(ctx.db, {
      email: "analyst@example.com",
      password: PASSWORD,
      role: "read_only",
    });
    token = await loginToken(ctx.app, "analyst@example.com", PASSWORD);
  });

  afterAll(async () => {
    await closeTestApp(ctx.app, ctx.db);
  });

  afterEach(async () => {
    await resetDb(ctx.db);
    // re-create user after reset
    await createUserDirect(ctx.db, {
      email: "analyst@example.com",
      password: PASSWORD,
      role: "read_only",
    });
    token = await loginToken(ctx.app, "analyst@example.com", PASSWORD);
  });

  it("401 without token on /analytics/kpis", async () => {
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/analytics/kpis",
    });
    expect(res.statusCode).toBe(401);
  });

  it("401 without token on /analytics/trends", async () => {
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/analytics/trends",
    });
    expect(res.statusCode).toBe(401);
  });

  it("GET /analytics/kpis returns all expected keys", async () => {
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/analytics/kpis",
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { data: Record<string, unknown> };
    const keys = [
      "mrr",
      "active_customers",
      "arpu",
      "churn_rate",
      "sla_hit_rate",
      "dunning_conversion",
      "days_to_activate",
      "dispatch_completion_rate",
      "open_tickets_by_priority",
    ];
    for (const key of keys) {
      expect(body.data).toHaveProperty(key);
    }
    const otp = body.data.open_tickets_by_priority as Record<string, number>;
    expect(otp).toHaveProperty("urgent");
    expect(otp).toHaveProperty("high");
    expect(otp).toHaveProperty("normal");
    expect(otp).toHaveProperty("low");
  });

  it("GET /analytics/trends returns arrays", async () => {
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/analytics/trends?days=7",
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { data: { mrr_trend: unknown[]; ticket_volume_trend: unknown[] } };
    expect(Array.isArray(body.data.mrr_trend)).toBe(true);
    expect(Array.isArray(body.data.ticket_volume_trend)).toBe(true);
    expect(body.data.mrr_trend.length).toBe(7);
    expect(body.data.ticket_volume_trend.length).toBe(7);
  });

  it("?days is capped at 365", async () => {
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/analytics/trends?days=400",
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(400);
  });
});
