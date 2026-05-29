/**
 * Operator user management API tests.
 *
 * Covers:
 *   - 401 without token on all routes
 *   - 403 for non-admin trying any mutation
 *   - admin can list, create, patch, disable, enable, reset-password
 *   - create returns the generated password exactly once
 *   - can't change own role (refuses with clear error)
 *   - disabled user cannot log in
 *   - duplicate email returns 409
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
const LONG_PASSWORD = "strongpassword99";

describe("users", () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;

  beforeAll(async () => { ctx = await createTestApp(); });
  afterAll(async () => { await closeTestApp(ctx.app, ctx.db); });
  afterEach(async () => { await resetDb(ctx.db); });

  async function asAdmin(email = "admin@example.com") {
    await createUserDirect(ctx.db, { email, password: PASSWORD, role: "admin" });
    return loginToken(ctx.app, email, PASSWORD);
  }

  async function asOperator(email = "op@example.com") {
    await createUserDirect(ctx.db, { email, password: PASSWORD, role: "operator" });
    return loginToken(ctx.app, email, PASSWORD);
  }

  // ── 401 guards ────────────────────────────────────────────────────────

  it("401s on GET /users without token", async () => {
    const r = await ctx.app.inject({ method: "GET", url: "/api/v1/users" });
    expect(r.statusCode).toBe(401);
  });

  it("401s on POST /users without token", async () => {
    const r = await ctx.app.inject({
      method: "POST", url: "/api/v1/users",
      payload: { email: "x@x.com", role: "operator" },
    });
    expect(r.statusCode).toBe(401);
  });

  // ── 403 for non-admin mutations ───────────────────────────────────────

  it("403 for operator trying to create a user", async () => {
    const token = await asOperator();
    const r = await ctx.app.inject({
      method: "POST", url: "/api/v1/users",
      headers: authHeader(token),
      payload: { email: "new@example.com", role: "read_only" },
    });
    expect(r.statusCode).toBe(403);
  });

  it("403 for read_only trying to disable a user", async () => {
    const adminId = await createUserDirect(ctx.db, {
      email: "admin2@example.com", password: PASSWORD, role: "admin",
    });
    await createUserDirect(ctx.db, { email: "ro@example.com", password: PASSWORD, role: "read_only" });
    const roToken = await loginToken(ctx.app, "ro@example.com", PASSWORD);
    const r = await ctx.app.inject({
      method: "POST", url: `/api/v1/users/${adminId}/disable`,
      headers: authHeader(roToken),
    });
    expect(r.statusCode).toBe(403);
  });

  // ── admin: list ───────────────────────────────────────────────────────

  it("admin can list users", async () => {
    const token = await asAdmin();
    const r = await ctx.app.inject({
      method: "GET", url: "/api/v1/users",
      headers: authHeader(token),
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { data: any[]; count: number };
    expect(body.data.length).toBeGreaterThan(0);
  });

  it("list filters by role", async () => {
    const token = await asAdmin();
    await createUserDirect(ctx.db, { email: "ro2@example.com", password: PASSWORD, role: "read_only" });
    const r = await ctx.app.inject({
      method: "GET", url: "/api/v1/users?role=read_only",
      headers: authHeader(token),
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { data: any[] };
    expect(body.data.every((u: any) => u.role === "read_only")).toBe(true);
  });

  // ── admin: create ─────────────────────────────────────────────────────

  it("admin creates a user without providing a password -- returns temp_password once", async () => {
    const token = await asAdmin();
    const r = await ctx.app.inject({
      method: "POST", url: "/api/v1/users",
      headers: authHeader(token),
      payload: { email: "newop@example.com", role: "operator" },
    });
    expect(r.statusCode).toBe(201);
    const body = r.json() as { data: any; temp_password: string };
    expect(body.temp_password).toBeTruthy();
    expect(body.temp_password.length).toBeGreaterThanOrEqual(16);
    expect(body.data.role).toBe("operator");
    expect(body.data.status).toBe("active");
  });

  it("admin creates a user with explicit password -- no temp_password in response", async () => {
    const token = await asAdmin();
    const r = await ctx.app.inject({
      method: "POST", url: "/api/v1/users",
      headers: authHeader(token),
      payload: { email: "explicit@example.com", role: "read_only", password: LONG_PASSWORD },
    });
    expect(r.statusCode).toBe(201);
    const body = r.json() as any;
    expect(body.temp_password).toBeUndefined();
  });

  it("duplicate email returns 409", async () => {
    const token = await asAdmin();
    await createUserDirect(ctx.db, { email: "dup@example.com", password: PASSWORD, role: "operator" });
    const r = await ctx.app.inject({
      method: "POST", url: "/api/v1/users",
      headers: authHeader(token),
      payload: { email: "dup@example.com", role: "operator" },
    });
    expect(r.statusCode).toBe(409);
  });

  // ── admin: patch ──────────────────────────────────────────────────────

  it("admin can patch display_name and role", async () => {
    const token = await asAdmin();
    const targetId = await createUserDirect(ctx.db, {
      email: "target@example.com", password: PASSWORD, role: "read_only",
    });
    const r = await ctx.app.inject({
      method: "PATCH", url: `/api/v1/users/${targetId}`,
      headers: authHeader(token),
      payload: { display_name: "Updated Name", role: "operator" },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { data: any };
    expect(body.data.display_name).toBe("Updated Name");
    expect(body.data.role).toBe("operator");
  });

  it("admin cannot change their own role", async () => {
    const email = "selfadmin@example.com";
    const id = await createUserDirect(ctx.db, { email, password: PASSWORD, role: "admin" });
    const token = await loginToken(ctx.app, email, PASSWORD);
    const r = await ctx.app.inject({
      method: "PATCH", url: `/api/v1/users/${id}`,
      headers: authHeader(token),
      payload: { role: "read_only" },
    });
    expect(r.statusCode).toBe(403);
    const body = r.json() as { error: string };
    expect(body.error).toMatch(/own role/i);
  });

  // ── admin: disable / enable ───────────────────────────────────────────

  it("admin can disable and re-enable a user", async () => {
    const token = await asAdmin();
    const targetId = await createUserDirect(ctx.db, {
      email: "toggled@example.com", password: PASSWORD, role: "operator",
    });

    const dis = await ctx.app.inject({
      method: "POST", url: `/api/v1/users/${targetId}/disable`,
      headers: authHeader(token),
    });
    expect(dis.statusCode).toBe(200);
    expect(dis.json().data.status).toBe("disabled");

    const en = await ctx.app.inject({
      method: "POST", url: `/api/v1/users/${targetId}/enable`,
      headers: authHeader(token),
    });
    expect(en.statusCode).toBe(200);
    expect(en.json().data.status).toBe("active");
  });

  // ── disabled user cannot log in ───────────────────────────────────────

  it("disabled user is rejected at login", async () => {
    await ctx.db.query(
      `INSERT INTO app_user (email, password_hash, role, status)
       VALUES ('disabled@example.com', '$2a$12$placeholder', 'operator', 'disabled')`,
    );
    const r = await ctx.app.inject({
      method: "POST", url: "/api/v1/auth/login",
      payload: { email: "disabled@example.com", password: "anything" },
    });
    expect(r.statusCode).toBe(401);
    expect(r.body).toMatch(/disabled/i);
  });

  // ── admin: reset-password ─────────────────────────────────────────────

  it("admin can reset a user's password and get a new temp password", async () => {
    const token = await asAdmin();
    const targetId = await createUserDirect(ctx.db, {
      email: "resetme@example.com", password: PASSWORD, role: "operator",
    });
    const r = await ctx.app.inject({
      method: "POST", url: `/api/v1/users/${targetId}/reset-password`,
      headers: authHeader(token),
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { temp_password: string };
    expect(body.temp_password).toBeTruthy();
    expect(body.temp_password.length).toBeGreaterThanOrEqual(16);

    // New password should work for login
    const login = await ctx.app.inject({
      method: "POST", url: "/api/v1/auth/login",
      payload: { email: "resetme@example.com", password: body.temp_password },
    });
    expect(login.statusCode).toBe(200);
  });

  // ── GET /users/:id ────────────────────────────────────────────────────

  it("GET /users/:id returns user detail", async () => {
    const token = await asAdmin();
    const targetId = await createUserDirect(ctx.db, {
      email: "detail@example.com", password: PASSWORD, role: "read_only", name: "Detail User",
    });
    const r = await ctx.app.inject({
      method: "GET", url: `/api/v1/users/${targetId}`,
      headers: authHeader(token),
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { data: any };
    expect(body.data.email).toBe("detail@example.com");
    expect(body.data.display_name).toBe("Detail User");
  });

  it("GET /users/:id returns 404 for unknown id", async () => {
    const token = await asAdmin();
    const r = await ctx.app.inject({
      method: "GET", url: "/api/v1/users/00000000-0000-0000-0000-000000000000",
      headers: authHeader(token),
    });
    expect(r.statusCode).toBe(404);
  });
});
