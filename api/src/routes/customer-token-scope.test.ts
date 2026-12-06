/**
 * A customer-portal token must never reach a staff route.
 *
 * Customer and staff tokens are signed with the same secret, and many staff
 * read routes are guarded by `authenticate` alone, so the confinement lives in
 * that hook (app.ts). This suite walks every registered route rather than a
 * hand-kept list, so a staff route added later is covered without a new test.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import {
  authHeader,
  closeTestApp,
  createCustomerUserDirect,
  createTestApp,
  createUserDirect,
  customerLoginToken,
  loginToken,
  resetDb,
} from "../test-helpers/helpers.js";

const PASSWORD = "Test-password-12";
const UUID = "00000000-0000-4000-8000-000000000000";

/** Routes that answer without any token: sign-in, password reset, health. */
const PUBLIC = new Set([
  "GET /health",
  "GET /health/ready",
  "POST /api/v1/auth/login",
  "POST /api/v1/customer/login",
  "POST /api/v1/customer/logout",
  "POST /api/v1/customer/request-password-reset",
  "POST /api/v1/customer/reset-password",
]);

/** Every (method, route pattern) pair the app registered. */
function listRoutes(printed: string): Array<{ method: string; pattern: string }> {
  const routes: Array<{ method: string; pattern: string }> = [];
  const stack: string[] = [];
  for (const raw of printed.split("\n")) {
    const m = /^([│ ]*)[├└]── (\S+?)(?: \(([A-Z, ]+)\))?$/.exec(raw.trimEnd());
    if (!m) continue;
    const depth = m[1].length / 4;
    stack.length = depth;
    stack[depth] = m[2];
    if (!m[3]) continue;
    for (const method of m[3].split(", ")) {
      if (method === "HEAD" || method === "OPTIONS") continue;
      routes.push({ method, pattern: stack.join("") });
    }
  }
  return routes;
}

describe("customer token scope", () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;

  beforeAll(async () => { ctx = await createTestApp(); });
  afterAll(async () => { await closeTestApp(ctx.app, ctx.db); });
  afterEach(async () => { await resetDb(ctx.db); });

  async function customerToken(): Promise<string> {
    const r = await ctx.db.query(
      `INSERT INTO account (account_number, account_type)
       VALUES ('ACC-SCOPE-1', 'residential') RETURNING id`,
    );
    await createCustomerUserDirect(ctx.db, {
      account_id: r.rows[0].id,
      email: "scope@example.com",
      password: PASSWORD,
    });
    return customerLoginToken(ctx.app, "scope@example.com", PASSWORD);
  }

  it("every staff route answers a customer token with 403", async () => {
    const token = await customerToken();
    const routes = listRoutes(ctx.app.printRoutes({ commonPrefix: false }));
    // Guards the parser above: if the printed format changes, fail loudly
    // instead of passing on an empty list.
    expect(routes.length).toBeGreaterThan(150);

    const staff = routes.filter(
      (r) =>
        !PUBLIC.has(`${r.method} ${r.pattern}`) &&
        !r.pattern.startsWith("/api/v1/customer/"),
    );
    expect(staff.length).toBeGreaterThan(120);

    const reached: string[] = [];
    for (const r of staff) {
      const res = await ctx.app.inject({
        method: r.method as "GET",
        url: r.pattern.replace(/:[A-Za-z_]+/g, UUID),
        headers: authHeader(token),
        payload: r.method === "GET" || r.method === "DELETE" ? undefined : {},
      });
      if (res.statusCode !== 403) reached.push(`${res.statusCode} ${r.method} ${r.pattern}`);
    }
    expect(reached).toEqual([]);
  });

  it("every route outside the public list answers 401 without a token", async () => {
    const routes = listRoutes(ctx.app.printRoutes({ commonPrefix: false }));
    const guarded = routes.filter((r) => !PUBLIC.has(`${r.method} ${r.pattern}`));
    expect(guarded.length).toBeGreaterThan(150);

    const open: string[] = [];
    for (const r of guarded) {
      const res = await ctx.app.inject({
        method: r.method as "GET",
        url: r.pattern.replace(/:[A-Za-z_]+/g, UUID),
        payload: r.method === "GET" || r.method === "DELETE" ? undefined : {},
      });
      if (res.statusCode !== 401) open.push(`${res.statusCode} ${r.method} ${r.pattern}`);
    }
    expect(open).toEqual([]);
  });

  it("a customer token still works on the portal routes", async () => {
    const token = await customerToken();
    for (const url of ["/api/v1/customer/me", "/api/v1/customer/account", "/api/v1/customer/invoices", "/api/v1/customer/tickets"]) {
      const res = await ctx.app.inject({ method: "GET", url, headers: authHeader(token) });
      expect(res.statusCode, url).toBe(200);
    }
  });

  it("staff tokens are unaffected: read_only can still read, and is still refused on the portal", async () => {
    await createUserDirect(ctx.db, { email: "ro@example.com", password: PASSWORD, role: "read_only" });
    const token = await loginToken(ctx.app, "ro@example.com", PASSWORD);
    for (const url of ["/api/v1/accounts", "/api/v1/tickets", "/api/v1/invoices"]) {
      const res = await ctx.app.inject({ method: "GET", url, headers: authHeader(token) });
      expect(res.statusCode, url).toBe(200);
    }
    const portal = await ctx.app.inject({ method: "GET", url: "/api/v1/customer/me", headers: authHeader(token) });
    expect(portal.statusCode).toBe(403);
  });
});
