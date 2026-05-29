/**
 * Tests for the in-process event bus and HMAC signing.
 *
 * Uses a real test DB for the subscription/delivery row queries.
 * The outbound HTTP call is intercepted via vi.spyOn(global, 'fetch').
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, vi, afterEach } from "vitest";
import { createHmac } from "crypto";
import { Pool } from "pg";

import { eventBus, computeHmac } from "./events.js";

const DATABASE_URL =
  process.env.DATABASE_URL ?? "postgresql://conduit:conduit@localhost:5432/conduit";

let db: Pool;

beforeAll(async () => {
  db = new Pool({ connectionString: DATABASE_URL });
});

afterAll(async () => {
  await db.end();
});

beforeEach(async () => {
  await db.query("DELETE FROM webhook_delivery");
  await db.query("DELETE FROM webhook_subscription");
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function createSubscription(opts: {
  eventTypes: string[];
  url?: string;
  isActive?: boolean;
}) {
  const r = await db.query(
    `INSERT INTO webhook_subscription
         (name, url, signing_secret, event_types, is_active, created_by)
     VALUES ('test', $1, 'test-secret', $2, $3, 'test')
     RETURNING *`,
    [
      opts.url ?? "https://example.com/hook",
      opts.eventTypes,
      opts.isActive ?? true,
    ],
  );
  return r.rows[0];
}

async function waitForDeliveries(subscriptionId: string, timeout = 500): Promise<any[]> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const r = await db.query(
      `SELECT * FROM webhook_delivery WHERE subscription_id = $1 AND status != 'pending'`,
      [subscriptionId],
    );
    if (r.rowCount! > 0) return r.rows;
    await new Promise((res) => setTimeout(res, 20));
  }
  return [];
}

describe("computeHmac", () => {
  it("produces correct HMAC-SHA256 hex digest", () => {
    const secret = "my-secret";
    const body = '{"hello":"world"}';
    const expected = createHmac("sha256", secret).update(body).digest("hex");
    expect(computeHmac(secret, body)).toBe(expected);
  });

  it("different secrets produce different signatures", () => {
    const body = "same body";
    expect(computeHmac("secret1", body)).not.toBe(computeHmac("secret2", body));
  });
});

describe("eventBus.emit", () => {
  it("dispatches to a matching subscription and creates a delivery row", async () => {
    const fetchMock = vi.spyOn(global, "fetch").mockResolvedValueOnce(
      new Response("ok", { status: 200 }),
    );

    const sub = await createSubscription({ eventTypes: ["ticket.created"] });

    eventBus.emit("ticket.created", { ticket_id: "abc" }, { db });

    const rows = await waitForDeliveries(sub.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("success");
    expect(rows[0].event_type).toBe("ticket.created");

    fetchMock.mockRestore();
  });

  it("sends correct HMAC signature header", async () => {
    let capturedHeaders: Headers | undefined;
    vi.spyOn(global, "fetch").mockImplementationOnce(async (_, init) => {
      capturedHeaders = new Headers(init?.headers as Record<string, string>);
      return new Response("ok", { status: 200 });
    });

    const sub = await db.query(
      `INSERT INTO webhook_subscription
           (name, url, signing_secret, event_types, is_active, created_by)
       VALUES ('hmac-test', 'https://example.com/hook', 'mysecret', ARRAY['invoice.paid'], TRUE, 'test')
       RETURNING *`,
    );
    const subId = sub.rows[0].id;

    eventBus.emit("invoice.paid", { invoice_id: "xyz" }, { db });
    await waitForDeliveries(subId);

    const sig = capturedHeaders?.get("x-conduit-signature");
    expect(sig).toMatch(/^sha256=[0-9a-f]{64}$/);
  });

  it("wildcard * event_type matches any event", async () => {
    const fetchMock = vi.spyOn(global, "fetch").mockResolvedValue(
      new Response("ok", { status: 200 }),
    );

    const sub = await createSubscription({ eventTypes: ["*"] });

    eventBus.emit("dispatch.scheduled", { assignment_id: "a1" }, { db });

    const rows = await waitForDeliveries(sub.id);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0].event_type).toBe("dispatch.scheduled");

    fetchMock.mockRestore();
  });

  it("does not dispatch to subscriptions with non-matching event types", async () => {
    const fetchMock = vi.spyOn(global, "fetch").mockResolvedValue(
      new Response("ok", { status: 200 }),
    );

    const sub = await createSubscription({ eventTypes: ["invoice.paid"] });

    eventBus.emit("ticket.created", { ticket_id: "t1" }, { db });

    // Allow time for async dispatch
    await new Promise((r) => setTimeout(r, 200));

    const r = await db.query(
      `SELECT * FROM webhook_delivery WHERE subscription_id = $1`,
      [sub.id],
    );
    expect(r.rowCount).toBe(0);

    fetchMock.mockRestore();
  });

  it("marks delivery as failed on non-2xx response", async () => {
    vi.spyOn(global, "fetch").mockResolvedValueOnce(
      new Response("server error", { status: 500 }),
    );

    const sub = await createSubscription({ eventTypes: ["ticket.transitioned"] });

    eventBus.emit("ticket.transitioned", { ticket_id: "t1", from: "new", to: "assigned" }, { db });

    const rows = await waitForDeliveries(sub.id);
    expect(rows[0].status).toBe("failed");
    expect(rows[0].http_status).toBe(500);
  });

  it("marks delivery as failed on network error", async () => {
    vi.spyOn(global, "fetch").mockRejectedValueOnce(new Error("ECONNREFUSED"));

    const sub = await createSubscription({ eventTypes: ["dispatch.completed"] });

    eventBus.emit("dispatch.completed", { assignment_id: "a1" }, { db });

    const rows = await waitForDeliveries(sub.id);
    expect(rows[0].status).toBe("failed");
    expect(rows[0].error_message).toContain("ECONNREFUSED");
  });

  it("does not dispatch to inactive subscriptions", async () => {
    const fetchMock = vi.spyOn(global, "fetch").mockResolvedValue(
      new Response("ok", { status: 200 }),
    );

    const sub = await createSubscription({ eventTypes: ["ticket.created"], isActive: false });

    eventBus.emit("ticket.created", { ticket_id: "t1" }, { db });

    await new Promise((r) => setTimeout(r, 200));

    const r = await db.query(
      `SELECT * FROM webhook_delivery WHERE subscription_id = $1`,
      [sub.id],
    );
    expect(r.rowCount).toBe(0);

    fetchMock.mockRestore();
  });
});
