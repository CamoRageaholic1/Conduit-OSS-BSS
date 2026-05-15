/**
 * Ticketing API tests.
 *
 * Covers:
 *   - JWT + RBAC (401 without token, 403 read_only mutations)
 *   - Create + list + get + filter
 *   - State machine: legal + illegal transitions, status auto-bumps
 *   - Comments add to thread
 *   - SLA deadlines computed correctly on create
 *   - GET /tickets/:id returns parent and children_count fields
 *
 * Stubs Temporal so create / transition routes don't try to spin up
 * a real SlaMonitorWorkflow.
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

describe("tickets", () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => {
    await closeTestApp(ctx.app, ctx.db);
  });
  afterEach(async () => {
    await resetDb(ctx.db);
  });

  async function asOperator(email = "op@example.com"): Promise<string> {
    await createUserDirect(ctx.db, {
      email,
      password: PASSWORD,
      role: "operator",
    });
    return loginToken(ctx.app, email, PASSWORD);
  }

  it("401s without a token", async () => {
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/tickets",
    });
    expect(res.statusCode).toBe(401);
  });

  it("read_only can list but cannot create", async () => {
    await createUserDirect(ctx.db, {
      email: "ro@example.com",
      password: PASSWORD,
      role: "read_only",
    });
    const token = await loginToken(ctx.app, "ro@example.com", PASSWORD);

    const list = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/tickets",
      headers: authHeader(token),
    });
    expect(list.statusCode).toBe(200);

    const create = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/tickets",
      headers: authHeader(token),
      payload: { type: "support", source: "phone", subject: "blocked" },
    });
    expect(create.statusCode).toBe(403);
  });

  it("operator creates a ticket with computed SLA deadlines", async () => {
    const token = await asOperator();
    const before = Date.now();
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/tickets",
      headers: authHeader(token),
      payload: {
        type: "support",
        source: "phone",
        subject: "Router rebooting at random",
        priority: "normal",
      },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json() as { data: any };
    expect(body.data.ticket_number).toMatch(/^TKT-\d{6}-\d{6}$/);
    expect(body.data.status).toBe("new");
    expect(body.data.priority).toBe("normal");
    expect(body.data.opened_by).toBe("op@example.com");

    // normal -> 4h response, 48h resolution
    const opened = new Date(body.data.opened_at).getTime();
    const respDue = new Date(body.data.sla_response_due).getTime();
    const resoDue = new Date(body.data.sla_resolution_due).getTime();
    expect(respDue - opened).toBe(4 * 3600 * 1000);
    expect(resoDue - opened).toBe(48 * 3600 * 1000);
    expect(opened).toBeGreaterThanOrEqual(before);
  });

  it("urgent priority gets the tight SLA window", async () => {
    const token = await asOperator();
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/tickets",
      headers: authHeader(token),
      payload: {
        type: "outage",
        source: "phone",
        subject: "Whole-town outage",
        priority: "urgent",
      },
    });
    const body = res.json() as { data: any };
    const opened = new Date(body.data.opened_at).getTime();
    const respDue = new Date(body.data.sla_response_due).getTime();
    const resoDue = new Date(body.data.sla_resolution_due).getTime();
    expect(respDue - opened).toBe(15 * 60 * 1000);
    expect(resoDue - opened).toBe(4 * 3600 * 1000);
  });

  it("assigned_to + assigned_queue auto-bumps status to 'assigned'", async () => {
    const token = await asOperator();
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/tickets",
      headers: authHeader(token),
      payload: {
        type: "support",
        source: "internal",
        subject: "tier-1 followup",
        assigned_queue: "tier1",
      },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().data.status).toBe("assigned");
  });

  it("state machine rejects illegal transitions", async () => {
    const token = await asOperator();
    const create = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/tickets",
      headers: authHeader(token),
      payload: { type: "support", source: "phone", subject: "x" },
    });
    const id = create.json().data.id;

    // new -> resolved is illegal (must go through in_progress first)
    const res = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/tickets/${id}/transition`,
      headers: authHeader(token),
      payload: { to: "resolved" },
    });
    expect(res.statusCode).toBe(422);
    const body = res.json() as { error?: string; message?: string };
    expect(body.message ?? "").toMatch(/from 'new' to 'resolved'/);
  });

  it("happy-path transitions land lifecycle timestamps", async () => {
    const token = await asOperator();
    const create = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/tickets",
      headers: authHeader(token),
      payload: { type: "support", source: "phone", subject: "x" },
    });
    const id = create.json().data.id;

    // new -> in_progress (first response recorded)
    await ctx.app.inject({
      method: "POST",
      url: `/api/v1/tickets/${id}/transition`,
      headers: authHeader(token),
      payload: { to: "in_progress" },
    });
    // in_progress -> resolved
    await ctx.app.inject({
      method: "POST",
      url: `/api/v1/tickets/${id}/transition`,
      headers: authHeader(token),
      payload: { to: "resolved" },
    });
    // resolved -> closed
    const finalRes = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/tickets/${id}/transition`,
      headers: authHeader(token),
      payload: { to: "closed", comment: "Customer confirmed fixed." },
    });
    expect(finalRes.statusCode).toBe(200);
    const t = finalRes.json().data;
    expect(t.status).toBe("closed");
    expect(t.first_response_at).not.toBeNull();
    expect(t.resolved_at).not.toBeNull();
    expect(t.closed_at).not.toBeNull();

    // The transition comment should be in the thread
    const detail = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/tickets/${id}`,
      headers: authHeader(token),
    });
    const comments = detail.json().data.comments;
    expect(comments.length).toBe(1);
    expect(comments[0].body).toBe("Customer confirmed fixed.");
  });

  it("filters list by status + priority", async () => {
    const token = await asOperator();
    for (const [priority, subject] of [
      ["urgent", "fire"],
      ["low", "minor"],
      ["normal", "middling"],
    ] as const) {
      await ctx.app.inject({
        method: "POST",
        url: "/api/v1/tickets",
        headers: authHeader(token),
        payload: { type: "support", source: "phone", subject, priority },
      });
    }

    const urgentRes = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/tickets?priority=urgent",
      headers: authHeader(token),
    });
    const urgentBody = urgentRes.json() as { data: any[] };
    expect(urgentBody.data.length).toBe(1);
    expect(urgentBody.data[0].subject).toBe("fire");

    const closedRes = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/tickets?status=closed",
      headers: authHeader(token),
    });
    expect((closedRes.json() as { data: any[] }).data.length).toBe(0);
  });

  it("adds a comment to the thread", async () => {
    const token = await asOperator();
    const create = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/tickets",
      headers: authHeader(token),
      payload: { type: "support", source: "phone", subject: "x" },
    });
    const id = create.json().data.id;
    const res = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/tickets/${id}/comments`,
      headers: authHeader(token),
      payload: { body: "Reached out to the customer.", is_customer_visible: false },
    });
    expect(res.statusCode).toBe(201);
    const detail = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/tickets/${id}`,
      headers: authHeader(token),
    });
    const comments = detail.json().data.comments;
    expect(comments.length).toBe(1);
    expect(comments[0].author).toBe("op@example.com");
  });

  it("validates create payload via schema (400 on bad input)", async () => {
    const token = await asOperator();
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/tickets",
      headers: authHeader(token),
      payload: { type: "not_a_real_type", source: "phone", subject: "x" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("GET /tickets/:id always returns parent and children_count fields", async () => {
    const token = await asOperator();
    const createRes = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/tickets",
      headers: authHeader(token),
      payload: { type: "support", source: "phone", subject: "standalone ticket" },
    });
    const id = createRes.json().data.id;

    const res = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/tickets/${id}`,
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(200);
    const data = res.json().data;

    // Both fields must always be present
    expect("parent" in data).toBe(true);
    expect("children_count" in data).toBe(true);
    expect(data.parent).toBeNull();
    expect(data.children_count).toBe(0);
  });
});
