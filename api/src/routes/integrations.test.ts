/**
 * Integration route tests.
 *
 * Exercises the full CRUD surface for API keys and webhook subscriptions
 * via app.inject(). Verifies auth guards, plaintext/secret shown-once
 * semantics, revoke-before-delete enforcement, and the retry endpoint.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, vi, afterEach } from "vitest";
import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";

import { createTestApp, closeTestApp, resetDb, createUserDirect, loginToken, authHeader } from "../test-helpers/helpers.js";

let app: FastifyInstance;
let db: Pool;
let adminToken: string;
let operatorToken: string;

beforeAll(async () => {
  ({ app, db } = await createTestApp());
  await resetDb(db);

  await createUserDirect(db, { email: "admin@test.com", password: "pw123", role: "admin" });
  await createUserDirect(db, { email: "operator@test.com", password: "pw123", role: "operator" });

  adminToken = await loginToken(app, "admin@test.com", "pw123");
  operatorToken = await loginToken(app, "operator@test.com", "pw123");
});

afterAll(async () => {
  await closeTestApp(app, db);
});

beforeEach(async () => {
  await db.query("DELETE FROM webhook_delivery");
  await db.query("DELETE FROM webhook_subscription");
  await db.query("DELETE FROM api_key");
});

afterEach(() => {
  vi.restoreAllMocks();
});

// ── API Keys ────────────────────────────────────────────────────────────

describe("GET /api/v1/api-keys", () => {
  it("returns 401 without auth", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/api-keys" });
    expect(res.statusCode).toBe(401);
  });

  it("returns 200 with empty list for operator", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/api-keys",
      headers: authHeader(operatorToken),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual([]);
  });
});

describe("POST /api/v1/api-keys", () => {
  it("returns 403 for operator (admin required)", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/api-keys",
      headers: authHeader(operatorToken),
      payload: { name: "Test", scopes: ["tickets:read"] },
    });
    expect(res.statusCode).toBe(403);
  });

  it("creates a key and returns plaintext_token once", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/api-keys",
      headers: authHeader(adminToken),
      payload: { name: "My Integration", scopes: ["tickets:read", "accounts:read"] },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.data.name).toBe("My Integration");
    expect(body.data.hash).toBeUndefined();
    expect(body.plaintext_token).toMatch(/^ck_live_/);
  });

  it("returns 400 when scopes is missing", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/api-keys",
      headers: authHeader(adminToken),
      payload: { name: "Bad" },
    });
    expect(res.statusCode).toBe(400);
  });
});

describe("POST /api/v1/api-keys/:id/revoke", () => {
  it("revokes an active key", async () => {
    const create = await app.inject({
      method: "POST",
      url: "/api/v1/api-keys",
      headers: authHeader(adminToken),
      payload: { name: "Revoke Me", scopes: ["tickets:read"] },
    });
    const id = create.json().data.id;

    const res = await app.inject({
      method: "POST",
      url: `/api/v1/api-keys/${id}/revoke`,
      headers: authHeader(adminToken),
    });
    expect(res.statusCode).toBe(200);

    // Confirm revoked_at is set in DB
    const row = await db.query(`SELECT revoked_at FROM api_key WHERE id = $1`, [id]);
    expect(row.rows[0].revoked_at).not.toBeNull();
  });
});

describe("DELETE /api/v1/api-keys/:id", () => {
  it("returns 400 when key is not revoked", async () => {
    const create = await app.inject({
      method: "POST",
      url: "/api/v1/api-keys",
      headers: authHeader(adminToken),
      payload: { name: "Do Not Delete", scopes: ["tickets:read"] },
    });
    const id = create.json().data.id;

    const res = await app.inject({
      method: "DELETE",
      url: `/api/v1/api-keys/${id}`,
      headers: authHeader(adminToken),
    });
    expect(res.statusCode).toBe(400);
  });

  it("deletes a revoked key", async () => {
    const create = await app.inject({
      method: "POST",
      url: "/api/v1/api-keys",
      headers: authHeader(adminToken),
      payload: { name: "Delete Me", scopes: ["tickets:read"] },
    });
    const id = create.json().data.id;

    await app.inject({
      method: "POST",
      url: `/api/v1/api-keys/${id}/revoke`,
      headers: authHeader(adminToken),
    });

    const res = await app.inject({
      method: "DELETE",
      url: `/api/v1/api-keys/${id}`,
      headers: authHeader(adminToken),
    });
    expect(res.statusCode).toBe(204);

    const row = await db.query(`SELECT id FROM api_key WHERE id = $1`, [id]);
    expect(row.rowCount).toBe(0);
  });
});

// ── Webhook Subscriptions ────────────────────────────────────────────────

describe("GET /api/v1/webhook-subscriptions", () => {
  it("returns 401 without auth", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/webhook-subscriptions" });
    expect(res.statusCode).toBe(401);
  });

  it("returns 200 with operator token", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/webhook-subscriptions",
      headers: authHeader(operatorToken),
    });
    expect(res.statusCode).toBe(200);
  });
});

describe("POST /api/v1/webhook-subscriptions", () => {
  it("returns 403 for operator", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/webhook-subscriptions",
      headers: authHeader(operatorToken),
      payload: { name: "Test", url: "https://example.com/hook", event_types: ["ticket.created"] },
    });
    expect(res.statusCode).toBe(403);
  });

  it("creates subscription and returns signing_secret once", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/webhook-subscriptions",
      headers: authHeader(adminToken),
      payload: {
        name: "My Hook",
        url: "https://example.com/hook",
        event_types: ["ticket.created", "ticket.transitioned"],
      },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.data.name).toBe("My Hook");
    expect(body.signing_secret).toMatch(/^[0-9a-f]{64}$/);
    // signing_secret not exposed in the data object
    expect(body.data.signing_secret).toBeUndefined();
  });

  it("does not include signing_secret in subsequent list", async () => {
    await app.inject({
      method: "POST",
      url: "/api/v1/webhook-subscriptions",
      headers: authHeader(adminToken),
      payload: { name: "Hook2", url: "https://example.com/h", event_types: ["*"] },
    });

    const list = await app.inject({
      method: "GET",
      url: "/api/v1/webhook-subscriptions",
      headers: authHeader(operatorToken),
    });
    expect(list.json().data[0].signing_secret).toBeUndefined();
  });
});

describe("PATCH /api/v1/webhook-subscriptions/:id", () => {
  it("updates is_active and name", async () => {
    const create = await app.inject({
      method: "POST",
      url: "/api/v1/webhook-subscriptions",
      headers: authHeader(adminToken),
      payload: { name: "Patch Me", url: "https://example.com/h", event_types: ["ticket.created"] },
    });
    const id = create.json().data.id;

    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/webhook-subscriptions/${id}`,
      headers: authHeader(adminToken),
      payload: { is_active: false, name: "Patched Name" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.is_active).toBe(false);
    expect(res.json().data.name).toBe("Patched Name");
  });
});

describe("DELETE /api/v1/webhook-subscriptions/:id", () => {
  it("hard deletes and cascades to deliveries", async () => {
    const create = await app.inject({
      method: "POST",
      url: "/api/v1/webhook-subscriptions",
      headers: authHeader(adminToken),
      payload: { name: "Del Hook", url: "https://example.com/h", event_types: ["ticket.created"] },
    });
    const id = create.json().data.id;

    // Insert a delivery row
    await db.query(
      `INSERT INTO webhook_delivery (subscription_id, event_type, payload, status)
       VALUES ($1, 'ticket.created', '{}', 'success')`,
      [id],
    );

    const res = await app.inject({
      method: "DELETE",
      url: `/api/v1/webhook-subscriptions/${id}`,
      headers: authHeader(adminToken),
    });
    expect(res.statusCode).toBe(204);

    const deliveries = await db.query(
      `SELECT id FROM webhook_delivery WHERE subscription_id = $1`,
      [id],
    );
    expect(deliveries.rowCount).toBe(0);
  });
});

describe("POST /api/v1/webhook-subscriptions/:id/test", () => {
  it("fires a test delivery and returns the row", async () => {
    vi.spyOn(global, "fetch").mockResolvedValueOnce(
      new Response("ok", { status: 200 }),
    );

    const create = await app.inject({
      method: "POST",
      url: "/api/v1/webhook-subscriptions",
      headers: authHeader(adminToken),
      payload: { name: "Test Hook", url: "https://example.com/hook", event_types: ["ticket.created"] },
    });
    const id = create.json().data.id;

    const res = await app.inject({
      method: "POST",
      url: `/api/v1/webhook-subscriptions/${id}/test`,
      headers: authHeader(operatorToken),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.status).toBe("success");
    expect(res.json().data.event_type).toBe("test");
  });
});

// ── Webhook Deliveries ────────────────────────────────────────────────────

describe("POST /api/v1/webhook-deliveries/:id/retry", () => {
  it("creates a new delivery row with incremented attempt", async () => {
    // Set up a subscription with a known signing_secret
    const subRes = await db.query(
      `INSERT INTO webhook_subscription
           (name, url, signing_secret, event_types, is_active, created_by)
       VALUES ('retry-sub', 'https://example.com/hook', 'retrySecret', ARRAY['ticket.created'], TRUE, 'test')
       RETURNING *`,
    );
    const subId = subRes.rows[0].id;

    // Insert original delivery
    const origRes = await db.query(
      `INSERT INTO webhook_delivery
           (subscription_id, event_type, event_id, payload, status, http_status, attempt)
       VALUES ($1, 'ticket.created', gen_random_uuid(), '{"event_type":"ticket.created","event_id":"x","payload":{}}', 'failed', 500, 1)
       RETURNING *`,
      [subId],
    );
    const origId = origRes.rows[0].id;

    vi.spyOn(global, "fetch").mockResolvedValueOnce(
      new Response("ok", { status: 200 }),
    );

    const res = await app.inject({
      method: "POST",
      url: `/api/v1/webhook-deliveries/${origId}/retry`,
      headers: authHeader(operatorToken),
    });
    expect(res.statusCode).toBe(201);
    const retryRow = res.json().data;
    expect(retryRow.attempt).toBe(2);
    expect(retryRow.status).toBe("success");

    // The original row is still there
    const rows = await db.query(
      `SELECT id FROM webhook_delivery WHERE event_id = $1`,
      [origRes.rows[0].event_id],
    );
    expect(rows.rowCount).toBe(2);
  });
});
