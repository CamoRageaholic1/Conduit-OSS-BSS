/**
 * Org settings route tests.
 *
 * Covers:
 *   - 401 without token
 *   - 403 non-admin trying to PATCH
 *   - GET returns seeded row
 *   - PATCH updates and returns new row
 *   - Invalid time_zone returns 400
 *   - Invalid currency returns 400
 *   - Malformed business_hours returns 400
 *   - Cache: two GETs within 60s hit the DB only once
 */

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { invalidateSettingsCache } from "./settings.js";
import {
  authHeader,
  closeTestApp,
  createTestApp,
  createUserDirect,
  loginToken,
  resetDb,
} from "../test-helpers/helpers.js";

const PASSWORD = "test-password-1234";

describe("settings", () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => {
    await closeTestApp(ctx.app, ctx.db);
  });
  afterEach(async () => {
    await resetDb(ctx.db);
    // vi.resetModules() doesn't touch the already-loaded module
    // instance that the Fastify app holds. Use the exported cache
    // invalidator to clear the in-process cache between tests.
    invalidateSettingsCache();
  });

  async function asAdmin(email = "admin@example.com"): Promise<string> {
    await createUserDirect(ctx.db, { email, password: PASSWORD, role: "admin" });
    return loginToken(ctx.app, email, PASSWORD);
  }

  async function asOperator(email = "op@example.com"): Promise<string> {
    await createUserDirect(ctx.db, { email, password: PASSWORD, role: "operator" });
    return loginToken(ctx.app, email, PASSWORD);
  }

  it("401s without a token", async () => {
    const res = await ctx.app.inject({ method: "GET", url: "/api/v1/settings" });
    expect(res.statusCode).toBe(401);
  });

  it("403 when non-admin tries to PATCH", async () => {
    const token = await asOperator();
    const res = await ctx.app.inject({
      method: "PATCH",
      url: "/api/v1/settings",
      headers: authHeader(token),
      payload: { org_name: "Should fail" },
    });
    expect(res.statusCode).toBe(403);
  });

  it("GET returns the seeded row with default values", async () => {
    const token = await asOperator();
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/settings",
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(200);
    const { data } = res.json() as { data: Record<string, unknown> };
    expect(data.org_name).toBe("Conduit BSS");
    expect(data.time_zone).toBe("America/New_York");
    expect(data.currency).toBe("USD");
    expect(data.invoice_terms_days).toBe(30);
  });

  it("PATCH updates and returns the new row", async () => {
    const token = await asAdmin();
    const res = await ctx.app.inject({
      method: "PATCH",
      url: "/api/v1/settings",
      headers: authHeader(token),
      payload: {
        org_name: "Acme ISP",
        support_email: "support@acme.example",
        currency: "CAD",
        invoice_terms_days: 15,
      },
    });
    expect(res.statusCode).toBe(200);
    const { data } = res.json() as { data: Record<string, unknown> };
    expect(data.org_name).toBe("Acme ISP");
    expect(data.support_email).toBe("support@acme.example");
    expect(data.currency).toBe("CAD");
    expect(data.invoice_terms_days).toBe(15);
  });

  it("PATCH returns 400 for invalid time_zone format", async () => {
    const token = await asAdmin();
    const res = await ctx.app.inject({
      method: "PATCH",
      url: "/api/v1/settings",
      headers: authHeader(token),
      payload: { time_zone: "Not A Valid Timezone" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("PATCH returns 400 for invalid currency (lowercase)", async () => {
    const token = await asAdmin();
    const res = await ctx.app.inject({
      method: "PATCH",
      url: "/api/v1/settings",
      headers: authHeader(token),
      payload: { currency: "usd" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("PATCH returns 400 for invalid currency (too short)", async () => {
    const token = await asAdmin();
    const res = await ctx.app.inject({
      method: "PATCH",
      url: "/api/v1/settings",
      headers: authHeader(token),
      payload: { currency: "US" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("PATCH returns 400 for malformed business_hours day (wrong array length)", async () => {
    const token = await asAdmin();
    const res = await ctx.app.inject({
      method: "PATCH",
      url: "/api/v1/settings",
      headers: authHeader(token),
      payload: {
        business_hours: { mon: ["08:00"] },
      },
    });
    expect(res.statusCode).toBe(400);
  });

  it("PATCH returns 400 for business_hours with invalid time format", async () => {
    const token = await asAdmin();
    const res = await ctx.app.inject({
      method: "PATCH",
      url: "/api/v1/settings",
      headers: authHeader(token),
      payload: {
        business_hours: { mon: ["8:00", "17:00"] },
      },
    });
    expect(res.statusCode).toBe(400);
  });

  it("GET cache: two requests within 60s hit the DB only once", async () => {
    const token = await asOperator();

    const querySpy = vi.spyOn(ctx.db, "query");

    // First GET -- should hit DB.
    const r1 = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/settings",
      headers: authHeader(token),
    });
    expect(r1.statusCode).toBe(200);

    // Count how many times pool.query was called up to now.
    const callsAfterFirst = querySpy.mock.calls.length;
    expect(callsAfterFirst).toBeGreaterThan(0);

    // Second GET -- the cache should serve it; no extra pool.query for settings.
    const r2 = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/settings",
      headers: authHeader(token),
    });
    expect(r2.statusCode).toBe(200);

    // JWT verification and auth calls may run again, but the settings SELECT
    // should NOT appear again. We check the SELECT specifically.
    const settingsSelectCalls = querySpy.mock.calls.filter(
      (args) =>
        typeof args[0] === "string" &&
        args[0].includes("org_settings"),
    );
    // Exactly one SELECT against org_settings across both requests.
    expect(settingsSelectCalls.length).toBe(1);

    querySpy.mockRestore();
  });
});
