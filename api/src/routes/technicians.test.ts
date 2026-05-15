/**
 * Technician API tests.
 *
 * Covers:
 *   - 401 without token
 *   - read_only cannot create (403)
 *   - operator CRUD
 *   - skill + status filtering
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

describe("technicians", () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;

  beforeAll(async () => { ctx = await createTestApp(); });
  afterAll(async () => { await closeTestApp(ctx.app, ctx.db); });
  afterEach(async () => { await resetDb(ctx.db); });

  async function asOperator(email = "op@example.com"): Promise<string> {
    await createUserDirect(ctx.db, { email, password: PASSWORD, role: "operator" });
    return loginToken(ctx.app, email, PASSWORD);
  }

  async function createTech(token: string, overrides: Record<string, unknown> = {}) {
    return ctx.app.inject({
      method: "POST",
      url: "/api/v1/technicians",
      headers: authHeader(token),
      payload: {
        employee_number: "EMP-001",
        first_name: "Jane",
        last_name: "Smith",
        skills: ["fiber_splice", "calix_install"],
        ...overrides,
      },
    });
  }

  it("401s without a token", async () => {
    const res = await ctx.app.inject({ method: "GET", url: "/api/v1/technicians" });
    expect(res.statusCode).toBe(401);
  });

  it("read_only can list but cannot create", async () => {
    await createUserDirect(ctx.db, { email: "ro@example.com", password: PASSWORD, role: "read_only" });
    const token = await loginToken(ctx.app, "ro@example.com", PASSWORD);

    const list = await ctx.app.inject({
      method: "GET", url: "/api/v1/technicians", headers: authHeader(token),
    });
    expect(list.statusCode).toBe(200);

    const create = await ctx.app.inject({
      method: "POST", url: "/api/v1/technicians", headers: authHeader(token),
      payload: { employee_number: "X", first_name: "A", last_name: "B" },
    });
    expect(create.statusCode).toBe(403);
  });

  it("operator creates and reads a technician", async () => {
    const token = await asOperator();
    const res = await createTech(token);
    expect(res.statusCode).toBe(201);
    const { data } = res.json() as { data: any };
    expect(data.first_name).toBe("Jane");
    expect(data.skills).toContain("fiber_splice");
    expect(data.status).toBe("active");

    const detail = await ctx.app.inject({
      method: "GET", url: `/api/v1/technicians/${data.id}`, headers: authHeader(token),
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().data.assignments).toBeInstanceOf(Array);
  });

  it("filters by status", async () => {
    const token = await asOperator();
    await createTech(token, { employee_number: "E1", status: "active" });
    await createTech(token, { employee_number: "E2", first_name: "Bob", status: "on_leave" });

    const res = await ctx.app.inject({
      method: "GET", url: "/api/v1/technicians?status=active", headers: authHeader(token),
    });
    const body = res.json() as { data: any[] };
    expect(body.data.every((t: any) => t.status === "active")).toBe(true);
  });

  it("filters by skill", async () => {
    const token = await asOperator();
    await createTech(token, { employee_number: "E1", skills: ["fiber_splice"] });
    await createTech(token, { employee_number: "E2", first_name: "Bob", skills: ["aerial"] });

    const res = await ctx.app.inject({
      method: "GET", url: "/api/v1/technicians?skill=fiber_splice", headers: authHeader(token),
    });
    const body = res.json() as { data: any[] };
    expect(body.data).toHaveLength(1);
    expect(body.data[0].first_name).toBe("Jane");
  });

  it("patches a technician", async () => {
    const token = await asOperator();
    const created = (await createTech(token)).json().data;

    const res = await ctx.app.inject({
      method: "PATCH", url: `/api/v1/technicians/${created.id}`, headers: authHeader(token),
      payload: { status: "on_leave", notes: "Medical leave" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.status).toBe("on_leave");
    expect(res.json().data.notes).toBe("Medical leave");
  });

  it("400 on bad create payload", async () => {
    const token = await asOperator();
    const res = await ctx.app.inject({
      method: "POST", url: "/api/v1/technicians", headers: authHeader(token),
      payload: { first_name: "No number" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("404 on non-existent technician", async () => {
    const token = await asOperator();
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/technicians/00000000-0000-0000-0000-000000000000",
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(404);
  });
});
