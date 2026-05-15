/**
 * Schedule + exception API tests.
 *
 * Covers:
 *   - GET /technicians/:id/schedule returns empty pattern and exceptions
 *   - PUT replaces weekly pattern (transactional)
 *   - POST exception, PATCH exception, DELETE exception
 *   - 401 without token, 403 for read_only on mutations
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

describe("technician schedule", () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;

  beforeAll(async () => { ctx = await createTestApp(); });
  afterAll(async () => { await closeTestApp(ctx.app, ctx.db); });
  afterEach(async () => { await resetDb(ctx.db); });

  async function asOperator(email = "op@example.com"): Promise<string> {
    await createUserDirect(ctx.db, { email, password: PASSWORD, role: "operator" });
    return loginToken(ctx.app, email, PASSWORD);
  }

  async function asReadOnly(): Promise<string> {
    await createUserDirect(ctx.db, { email: "ro@example.com", password: PASSWORD, role: "read_only" });
    return loginToken(ctx.app, "ro@example.com", PASSWORD);
  }

  async function createTech(token: string) {
    const res = await ctx.app.inject({
      method: "POST", url: "/api/v1/technicians", headers: authHeader(token),
      payload: { employee_number: "EMP-001", first_name: "Jane", last_name: "Smith" },
    });
    return res.json().data;
  }

  it("401 without token on GET schedule", async () => {
    const res = await ctx.app.inject({ method: "GET", url: "/api/v1/technicians/some-id/schedule" });
    expect(res.statusCode).toBe(401);
  });

  it("GET schedule returns empty for a new technician", async () => {
    const token = await asOperator();
    const tech = await createTech(token);

    const res = await ctx.app.inject({
      method: "GET", url: `/api/v1/technicians/${tech.id}/schedule`, headers: authHeader(token),
    });
    expect(res.statusCode).toBe(200);
    const body = res.json().data;
    expect(body.weekly_pattern).toHaveLength(0);
    expect(body.exceptions).toHaveLength(0);
  });

  it("PUT weekly pattern saves and replaces rows", async () => {
    const token = await asOperator();
    const tech = await createTech(token);

    const pattern = [
      { weekday: 1, start_time: "08:00", end_time: "17:00" },
      { weekday: 2, start_time: "08:00", end_time: "17:00" },
      { weekday: 5, start_time: "09:00", end_time: "13:00" },
    ];

    const put1 = await ctx.app.inject({
      method: "PUT", url: `/api/v1/technicians/${tech.id}/schedule`, headers: authHeader(token),
      payload: { weekly_pattern: pattern },
    });
    expect(put1.statusCode).toBe(200);
    expect(put1.json().data.weekly_pattern).toHaveLength(3);

    const put2 = await ctx.app.inject({
      method: "PUT", url: `/api/v1/technicians/${tech.id}/schedule`, headers: authHeader(token),
      payload: { weekly_pattern: [{ weekday: 3, start_time: "09:00", end_time: "17:00" }] },
    });
    expect(put2.statusCode).toBe(200);
    expect(put2.json().data.weekly_pattern).toHaveLength(1);
    expect(put2.json().data.weekly_pattern[0].weekday).toBe(3);
  });

  it("PUT validates end_time > start_time", async () => {
    const token = await asOperator();
    const tech = await createTech(token);

    const res = await ctx.app.inject({
      method: "PUT", url: `/api/v1/technicians/${tech.id}/schedule`, headers: authHeader(token),
      payload: { weekly_pattern: [{ weekday: 1, start_time: "17:00", end_time: "08:00" }] },
    });
    expect(res.statusCode).toBe(400);
  });

  it("read_only cannot PUT weekly pattern", async () => {
    const opToken = await asOperator();
    const tech = await createTech(opToken);
    const roToken = await asReadOnly();

    const res = await ctx.app.inject({
      method: "PUT", url: `/api/v1/technicians/${tech.id}/schedule`, headers: authHeader(roToken),
      payload: { weekly_pattern: [] },
    });
    expect(res.statusCode).toBe(403);
  });

  it("POST exception creates a record", async () => {
    const token = await asOperator();
    const tech = await createTech(token);

    const res = await ctx.app.inject({
      method: "POST", url: `/api/v1/technicians/${tech.id}/exceptions`, headers: authHeader(token),
      payload: {
        kind: "pto",
        starts_at: "2030-07-01T00:00:00Z",
        ends_at: "2030-07-05T23:59:00Z",
        notes: "Vacation",
      },
    });
    expect(res.statusCode).toBe(201);
    const ex = res.json().data;
    expect(ex.kind).toBe("pto");
    expect(ex.notes).toBe("Vacation");
    return ex;
  });

  it("PATCH exception updates notes", async () => {
    const token = await asOperator();
    const tech = await createTech(token);

    const create = await ctx.app.inject({
      method: "POST", url: `/api/v1/technicians/${tech.id}/exceptions`, headers: authHeader(token),
      payload: { kind: "sick", starts_at: "2030-07-01T00:00:00Z", ends_at: "2030-07-02T00:00:00Z" },
    });
    const exId = create.json().data.id;

    const patch = await ctx.app.inject({
      method: "PATCH", url: `/api/v1/exceptions/${exId}`, headers: authHeader(token),
      payload: { notes: "Updated note" },
    });
    expect(patch.statusCode).toBe(200);
    expect(patch.json().data.notes).toBe("Updated note");
  });

  it("DELETE exception removes the record", async () => {
    const token = await asOperator();
    const tech = await createTech(token);

    const create = await ctx.app.inject({
      method: "POST", url: `/api/v1/technicians/${tech.id}/exceptions`, headers: authHeader(token),
      payload: { kind: "training", starts_at: "2030-07-01T08:00:00Z", ends_at: "2030-07-01T17:00:00Z" },
    });
    const exId = create.json().data.id;

    const del = await ctx.app.inject({
      method: "DELETE", url: `/api/v1/exceptions/${exId}`, headers: authHeader(token),
    });
    expect(del.statusCode).toBe(204);

    const schedule = await ctx.app.inject({
      method: "GET", url: `/api/v1/technicians/${tech.id}/schedule`, headers: authHeader(token),
    });
    expect(schedule.json().data.exceptions).toHaveLength(0);
  });

  it("read_only cannot create exceptions", async () => {
    const opToken = await asOperator();
    const tech = await createTech(opToken);
    const roToken = await asReadOnly();

    const res = await ctx.app.inject({
      method: "POST", url: `/api/v1/technicians/${tech.id}/exceptions`, headers: authHeader(roToken),
      payload: { kind: "pto", starts_at: "2030-07-01T00:00:00Z", ends_at: "2030-07-05T00:00:00Z" },
    });
    expect(res.statusCode).toBe(403);
  });
});
