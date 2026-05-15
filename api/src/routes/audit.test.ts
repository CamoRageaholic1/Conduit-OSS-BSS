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

async function seedActivity(db: any, rows: Array<{
  account_id?: string | null;
  actor?: string;
  action: string;
  entity_type: string;
  entity_id?: string | null;
  details?: Record<string, unknown>;
  created_at?: string;
}>) {
  for (const row of rows) {
    await db.query(
      `INSERT INTO activity (account_id, actor, action, entity_type, entity_id, details, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        row.account_id ?? null,
        row.actor ?? "test@example.com",
        row.action,
        row.entity_type,
        row.entity_id ?? null,
        JSON.stringify(row.details ?? {}),
        row.created_at ?? new Date().toISOString(),
      ]
    );
  }
}

describe("audit", () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let token: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    await createUserDirect(ctx.db, { email: "audit@example.com", password: PASSWORD, role: "read_only" });
    token = await loginToken(ctx.app, "audit@example.com", PASSWORD);
  });

  afterAll(async () => {
    await closeTestApp(ctx.app, ctx.db);
  });

  afterEach(async () => {
    await resetDb(ctx.db);
    await createUserDirect(ctx.db, { email: "audit@example.com", password: PASSWORD, role: "read_only" });
    token = await loginToken(ctx.app, "audit@example.com", PASSWORD);
  });

  it("401 without token", async () => {
    const res = await ctx.app.inject({ method: "GET", url: "/api/v1/audit" });
    expect(res.statusCode).toBe(401);
  });

  it("returns empty list when no rows", async () => {
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/audit",
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ data: unknown[]; count: number; has_more: boolean }>();
    expect(body.data).toEqual([]);
    expect(body.count).toBe(0);
    expect(body.has_more).toBe(false);
  });

  it("returns rows sorted most recent first", async () => {
    await seedActivity(ctx.db, [
      { action: "open_ticket", entity_type: "ticket", created_at: "2024-01-01T10:00:00Z" },
      { action: "close_ticket", entity_type: "ticket", created_at: "2024-01-02T10:00:00Z" },
    ]);
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/audit",
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ data: Array<{ action: string }> }>();
    expect(body.data[0].action).toBe("close_ticket");
    expect(body.data[1].action).toBe("open_ticket");
  });

  it("filter by actor (substring)", async () => {
    await seedActivity(ctx.db, [
      { actor: "alice@example.com", action: "open_ticket", entity_type: "ticket" },
      { actor: "bob@example.com", action: "open_ticket", entity_type: "ticket" },
    ]);
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/audit?actor=alice",
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ data: Array<{ actor: string }> }>();
    expect(body.data.length).toBe(1);
    expect(body.data[0].actor).toBe("alice@example.com");
  });

  it("filter by action (exact)", async () => {
    await seedActivity(ctx.db, [
      { action: "open_ticket", entity_type: "ticket" },
      { action: "close_ticket", entity_type: "ticket" },
    ]);
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/audit?action=open_ticket",
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ data: Array<{ action: string }> }>();
    expect(body.data.every((r) => r.action === "open_ticket")).toBe(true);
    expect(body.data.length).toBe(1);
  });

  it("filter by entity_type (exact)", async () => {
    await seedActivity(ctx.db, [
      { action: "open_ticket", entity_type: "ticket" },
      { action: "create_product", entity_type: "product" },
    ]);
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/audit?entity_type=ticket",
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ data: Array<{ entity_type: string }> }>();
    expect(body.data.every((r) => r.entity_type === "ticket")).toBe(true);
    expect(body.data.length).toBe(1);
  });

  it("date range filter (from/to)", async () => {
    await seedActivity(ctx.db, [
      { action: "a", entity_type: "ticket", created_at: "2024-01-01T00:00:00Z" },
      { action: "b", entity_type: "ticket", created_at: "2024-06-01T00:00:00Z" },
      { action: "c", entity_type: "ticket", created_at: "2024-12-01T00:00:00Z" },
    ]);
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/audit?from=2024-03-01T00:00:00Z&to=2024-09-01T00:00:00Z",
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ data: Array<{ action: string }> }>();
    expect(body.data.length).toBe(1);
    expect(body.data[0].action).toBe("b");
  });

  it("free-text q matches across actor, action, entity_type, and details", async () => {
    await seedActivity(ctx.db, [
      { action: "open_ticket", entity_type: "ticket", details: { reason: "fiber down" } },
      { action: "create_product", entity_type: "product" },
    ]);
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/audit?q=fiber",
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ data: unknown[] }>();
    expect(body.data.length).toBe(1);
  });

  it("pagination: limit + offset + has_more", async () => {
    const rows = Array.from({ length: 5 }, (_, i) => ({
      action: `action_${i}`,
      entity_type: "ticket",
      created_at: new Date(Date.now() - i * 1000).toISOString(),
    }));
    await seedActivity(ctx.db, rows);

    const first = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/audit?limit=3&offset=0",
      headers: authHeader(token),
    });
    expect(first.statusCode).toBe(200);
    const firstBody = first.json<{ data: unknown[]; count: number; has_more: boolean }>();
    expect(firstBody.data.length).toBe(3);
    expect(firstBody.count).toBe(5);
    expect(firstBody.has_more).toBe(true);

    const second = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/audit?limit=3&offset=3",
      headers: authHeader(token),
    });
    expect(second.statusCode).toBe(200);
    const secondBody = second.json<{ data: unknown[]; count: number; has_more: boolean }>();
    expect(secondBody.data.length).toBe(2);
    expect(secondBody.has_more).toBe(false);
  });

  it("distinct/actions returns sorted unique values", async () => {
    await seedActivity(ctx.db, [
      { action: "open_ticket", entity_type: "ticket" },
      { action: "close_ticket", entity_type: "ticket" },
      { action: "open_ticket", entity_type: "ticket" },
    ]);
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/audit/distinct/actions",
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ data: string[] }>();
    expect(body.data).toEqual(["close_ticket", "open_ticket"]);
  });

  it("distinct/entity-types returns sorted unique values", async () => {
    await seedActivity(ctx.db, [
      { action: "a", entity_type: "ticket" },
      { action: "b", entity_type: "product" },
    ]);
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/audit/distinct/entity-types",
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ data: string[] }>();
    expect(body.data).toEqual(["product", "ticket"]);
  });

  it("distinct/actors returns actors sorted by row count", async () => {
    await seedActivity(ctx.db, [
      { actor: "alice@example.com", action: "a", entity_type: "ticket" },
      { actor: "alice@example.com", action: "b", entity_type: "ticket" },
      { actor: "bob@example.com", action: "a", entity_type: "ticket" },
    ]);
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/audit/distinct/actors",
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ data: string[] }>();
    expect(body.data[0]).toBe("alice@example.com");
  });

  it("401 on distinct endpoints without token", async () => {
    for (const path of ["/audit/distinct/actions", "/audit/distinct/entity-types", "/audit/distinct/actors"]) {
      const res = await ctx.app.inject({ method: "GET", url: `/api/v1${path}` });
      expect(res.statusCode).toBe(401);
    }
  });
});
