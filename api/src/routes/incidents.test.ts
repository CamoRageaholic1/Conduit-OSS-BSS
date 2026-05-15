/**
 * Incident API tests.
 *
 * Covers:
 *   - JWT + RBAC (401 without token, 403 read_only mutations)
 *   - Create incident with no children
 *   - Link child: success, parent-not-outage rejection (400),
 *     already-linked rejection (409), self-link rejection (400), loop detection
 *   - Unlink child clears parent_ticket_id
 *   - List incidents respects status filter
 *   - GET incident returns children ordered by opened_at DESC
 *   - Promote ticket sets type='outage' and links provided children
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

describe("incidents", () => {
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
    await createUserDirect(ctx.db, { email, password: PASSWORD, role: "operator" });
    return loginToken(ctx.app, email, PASSWORD);
  }

  async function asReadOnly(): Promise<string> {
    await createUserDirect(ctx.db, { email: "ro@example.com", password: PASSWORD, role: "read_only" });
    return loginToken(ctx.app, "ro@example.com", PASSWORD);
  }

  async function createTicket(token: string, overrides: Record<string, unknown> = {}) {
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/tickets",
      headers: authHeader(token),
      payload: {
        type: "support",
        source: "phone",
        subject: "Test ticket",
        ...overrides,
      },
    });
    expect(res.statusCode).toBe(201);
    return res.json().data;
  }

  async function createIncident(token: string, overrides: Record<string, unknown> = {}) {
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/incidents",
      headers: authHeader(token),
      payload: {
        subject: "Fiber cut on Main St",
        priority: "urgent",
        ...overrides,
      },
    });
    return res;
  }

  // ── 401 / 403 ──────────────────────────────────────────────────────

  it("401s GET /incidents without token", async () => {
    const res = await ctx.app.inject({ method: "GET", url: "/api/v1/incidents" });
    expect(res.statusCode).toBe(401);
  });

  it("403 read_only cannot create incident", async () => {
    const token = await asReadOnly();
    const res = await createIncident(token);
    expect(res.statusCode).toBe(403);
  });

  it("403 read_only cannot link child", async () => {
    const opToken = await asOperator("op@example.com");
    const roToken = await asReadOnly();
    const incident = (await createIncident(opToken)).json().data;
    const child = await createTicket(opToken);
    const res = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/incidents/${incident.id}/link`,
      headers: authHeader(roToken),
      payload: { child_ticket_id: child.id },
    });
    expect(res.statusCode).toBe(403);
  });

  // ── Create incident ────────────────────────────────────────────────

  it("operator creates incident with no children", async () => {
    const token = await asOperator();
    const res = await createIncident(token);
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.data.type).toBe("outage");
    expect(body.data.ticket_number).toMatch(/^TKT-/);
    expect(body.child_results).toEqual([]);
  });

  it("creates incident and bulk-links children", async () => {
    const token = await asOperator();
    const child1 = await createTicket(token, { subject: "Customer A down" });
    const child2 = await createTicket(token, { subject: "Customer B down" });

    const res = await createIncident(token, {
      child_ticket_ids: [child1.id, child2.id],
    });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.child_results).toHaveLength(2);
    expect(body.child_results.every((r: any) => r.ok)).toBe(true);

    // Verify children are actually linked
    const detail = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/incidents/${body.data.id}`,
      headers: authHeader(token),
    });
    expect(detail.json().data.children).toHaveLength(2);
  });

  it("returns 207 when some bulk-link children fail", async () => {
    const token = await asOperator();

    // Create a child already linked to another outage
    const outage1 = (await createIncident(token)).json().data;
    const sharedChild = await createTicket(token, { subject: "shared" });
    await ctx.app.inject({
      method: "POST",
      url: `/api/v1/incidents/${outage1.id}/link`,
      headers: authHeader(token),
      payload: { child_ticket_id: sharedChild.id },
    });

    const goodChild = await createTicket(token, { subject: "good child" });
    const res = await createIncident(token, {
      subject: "Second outage",
      child_ticket_ids: [sharedChild.id, goodChild.id],
    });
    expect(res.statusCode).toBe(207);
    const body = res.json();
    const failResult = body.child_results.find((r: any) => r.child_ticket_id === sharedChild.id);
    expect(failResult.ok).toBe(false);
    const okResult = body.child_results.find((r: any) => r.child_ticket_id === goodChild.id);
    expect(okResult.ok).toBe(true);
  });

  // ── Link child ─────────────────────────────────────────────────────

  it("links a child ticket successfully", async () => {
    const token = await asOperator();
    const incident = (await createIncident(token)).json().data;
    const child = await createTicket(token);

    const res = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/incidents/${incident.id}/link`,
      headers: authHeader(token),
      payload: { child_ticket_id: child.id },
    });
    expect(res.statusCode).toBe(200);

    // Child should now have parent set
    const childDetail = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/tickets/${child.id}`,
      headers: authHeader(token),
    });
    expect(childDetail.json().data.parent_ticket_id).toBe(incident.id);
    expect(childDetail.json().data.parent).not.toBeNull();
    expect(childDetail.json().data.parent.id).toBe(incident.id);

    // Incident comment thread should have a "Linked child" entry
    const incDetail = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/incidents/${incident.id}`,
      headers: authHeader(token),
    });
    const comments = incDetail.json().data.comments;
    expect(comments.some((c: any) => c.body.includes("Linked child ticket"))).toBe(true);
  });

  it("rejects link when parent is not type=outage (400)", async () => {
    const token = await asOperator();
    const parent = await createTicket(token, { subject: "not an outage" });
    const child = await createTicket(token, { subject: "child" });

    const res = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/incidents/${parent.id}/link`,
      headers: authHeader(token),
      payload: { child_ticket_id: child.id },
    });
    expect(res.statusCode).toBe(400);
  });

  it("rejects self-link (400)", async () => {
    const token = await asOperator();
    const incident = (await createIncident(token)).json().data;

    const res = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/incidents/${incident.id}/link`,
      headers: authHeader(token),
      payload: { child_ticket_id: incident.id },
    });
    expect(res.statusCode).toBe(400);
  });

  it("rejects already-linked child (409)", async () => {
    const token = await asOperator();
    const incident1 = (await createIncident(token)).json().data;
    const incident2 = (await createIncident(token, { subject: "Second outage" })).json().data;
    const child = await createTicket(token);

    // Link to incident1 first
    await ctx.app.inject({
      method: "POST",
      url: `/api/v1/incidents/${incident1.id}/link`,
      headers: authHeader(token),
      payload: { child_ticket_id: child.id },
    });

    // Try to link to incident2 -- should 409
    const res = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/incidents/${incident2.id}/link`,
      headers: authHeader(token),
      payload: { child_ticket_id: child.id },
    });
    expect(res.statusCode).toBe(409);
  });

  it("rejects circular reference (400)", async () => {
    const token = await asOperator();
    // Create two outages and try to make one the child of the other
    // (would create: outage1 -> outage2 -> outage1 if allowed)
    // Simpler test: promote a ticket, then try to link its own parent as a child
    const incident = (await createIncident(token)).json().data;
    // Create another outage that has incident as a child
    const incident2 = (await createIncident(token, { subject: "Outage 2" })).json().data;

    // Link incident as child of incident2
    await ctx.app.inject({
      method: "POST",
      url: `/api/v1/incidents/${incident2.id}/link`,
      headers: authHeader(token),
      payload: { child_ticket_id: incident.id },
    });

    // Now try to link incident2 as child of incident -- would create loop
    // incident2 -> incident -> (incident2 would be a loop)
    // Actually we need incident.parent = incident2 and now try incident2.parent = incident
    // This is not quite right since incident is child of incident2.
    // Let's try: link incident as child of itself (already tested above).
    // Better test: create chain A -> B, try to link A as child of B
    const a = (await createIncident(token, { subject: "A" })).json().data;
    const _b = (await createIncident(token, { subject: "B" })).json().data;
    const c = await createTicket(token, { subject: "C" });

    // Link c under a
    await ctx.app.inject({
      method: "POST",
      url: `/api/v1/incidents/${a.id}/link`,
      headers: authHeader(token),
      payload: { child_ticket_id: c.id },
    });

    // Now try to make a child of b -- that's fine, not a loop
    // The loop case: try to make a child of c is blocked since c isn't outage type
    // Actual loop: make incident2 child of incident, then try to make incident child of incident2
    // incident is already child of incident2, incident2's parent chain: nothing -> incident2 -> incident
    // Trying to link incident2 as child of incident: walk incident's parent chain (incident2), find incident2 -- loop
    // But incident is already child of incident2, so incident.parent_ticket_id = incident2.id
    // incident is outage type. Try to make incident2 child of incident:
    // validateLink(incident.id, incident2.id): walk parent chain of incident (which is incident2 -> top)
    // cursor = incident, cursor.parent_ticket_id = incident2.id, is incident2.id === incident2.id? yes! -> loop
    const res = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/incidents/${incident.id}/link`,
      headers: authHeader(token),
      payload: { child_ticket_id: incident2.id },
    });
    expect(res.statusCode).toBe(400);
  });

  // ── Unlink child ───────────────────────────────────────────────────

  it("unlinks a child and clears parent_ticket_id", async () => {
    const token = await asOperator();
    const incident = (await createIncident(token)).json().data;
    const child = await createTicket(token);

    await ctx.app.inject({
      method: "POST",
      url: `/api/v1/incidents/${incident.id}/link`,
      headers: authHeader(token),
      payload: { child_ticket_id: child.id },
    });

    const res = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/incidents/${incident.id}/link/${child.id}`,
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(200);

    const childDetail = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/tickets/${child.id}`,
      headers: authHeader(token),
    });
    expect(childDetail.json().data.parent_ticket_id).toBeNull();
    expect(childDetail.json().data.parent).toBeNull();
  });

  // ── List incidents ─────────────────────────────────────────────────

  it("lists open incidents by default", async () => {
    const token = await asOperator();
    await createIncident(token, { subject: "Active outage" });
    const closedRes = await createIncident(token, { subject: "Old outage" });
    const closedId = closedRes.json().data.id;

    // Transition to closed
    await ctx.app.inject({
      method: "POST",
      url: `/api/v1/tickets/${closedId}/transition`,
      headers: authHeader(token),
      payload: { to: "in_progress" },
    });
    await ctx.app.inject({
      method: "POST",
      url: `/api/v1/tickets/${closedId}/transition`,
      headers: authHeader(token),
      payload: { to: "resolved" },
    });
    await ctx.app.inject({
      method: "POST",
      url: `/api/v1/tickets/${closedId}/transition`,
      headers: authHeader(token),
      payload: { to: "closed" },
    });

    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/incidents",
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    // Default filter excludes resolved/closed
    expect(data.some((i: any) => i.subject === "Active outage")).toBe(true);
    expect(data.some((i: any) => i.subject === "Old outage")).toBe(false);
  });

  it("status=closed filter returns only closed incidents", async () => {
    const token = await asOperator();
    const openRes = await createIncident(token, { subject: "Open outage" });
    const closedRes = await createIncident(token, { subject: "Closed outage" });
    const closedId = closedRes.json().data.id;
    await ctx.app.inject({ method: "POST", url: `/api/v1/tickets/${closedId}/transition`, headers: authHeader(token), payload: { to: "in_progress" } });
    await ctx.app.inject({ method: "POST", url: `/api/v1/tickets/${closedId}/transition`, headers: authHeader(token), payload: { to: "resolved" } });
    await ctx.app.inject({ method: "POST", url: `/api/v1/tickets/${closedId}/transition`, headers: authHeader(token), payload: { to: "closed" } });

    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/incidents?status=closed",
      headers: authHeader(token),
    });
    const data = res.json().data;
    expect(data.every((i: any) => i.status === "closed")).toBe(true);
    expect(data.some((i: any) => i.id === openRes.json().data.id)).toBe(false);
  });

  it("list includes child_count and affected_account_count", async () => {
    const token = await asOperator();
    const incident = (await createIncident(token)).json().data;
    const child1 = await createTicket(token);
    const child2 = await createTicket(token);
    await ctx.app.inject({
      method: "POST",
      url: `/api/v1/incidents/${incident.id}/link`,
      headers: authHeader(token),
      payload: { child_ticket_id: child1.id },
    });
    await ctx.app.inject({
      method: "POST",
      url: `/api/v1/incidents/${incident.id}/link`,
      headers: authHeader(token),
      payload: { child_ticket_id: child2.id },
    });

    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/incidents",
      headers: authHeader(token),
    });
    const found = res.json().data.find((i: any) => i.id === incident.id);
    expect(found.child_count).toBe(2);
    expect(typeof found.affected_account_count).toBe("number");
  });

  // ── GET /incidents/:id ─────────────────────────────────────────────

  it("returns children ordered by opened_at DESC", async () => {
    const token = await asOperator();
    const incident = (await createIncident(token)).json().data;
    const child1 = await createTicket(token, { subject: "First child" });
    const child2 = await createTicket(token, { subject: "Second child" });

    await ctx.app.inject({
      method: "POST",
      url: `/api/v1/incidents/${incident.id}/link`,
      headers: authHeader(token),
      payload: { child_ticket_id: child1.id },
    });
    await ctx.app.inject({
      method: "POST",
      url: `/api/v1/incidents/${incident.id}/link`,
      headers: authHeader(token),
      payload: { child_ticket_id: child2.id },
    });

    const res = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/incidents/${incident.id}`,
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(200);
    const children = res.json().data.children;
    expect(children).toHaveLength(2);
    // Most recently opened first
    const times = children.map((c: any) => new Date(c.opened_at).getTime());
    expect(times[0]).toBeGreaterThanOrEqual(times[1]);

    // Each child row has the expected fields
    expect(children[0]).toHaveProperty("ticket_number");
    expect(children[0]).toHaveProperty("status");
    expect(children[0]).toHaveProperty("account_id");
  });

  it("returns 400 for GET /incidents/:id on non-outage ticket", async () => {
    const token = await asOperator();
    const ticket = await createTicket(token);
    const res = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/incidents/${ticket.id}`,
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(400);
  });

  // ── Promote ────────────────────────────────────────────────────────

  it("promote sets type=outage on existing ticket", async () => {
    const token = await asOperator();
    const ticket = await createTicket(token, { subject: "Fiber cut" });
    expect(ticket.type).toBe("support");

    const res = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/tickets/${ticket.id}/promote`,
      headers: authHeader(token),
      payload: {},
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.type).toBe("outage");
  });

  it("promote also links provided children", async () => {
    const token = await asOperator();
    const parent = await createTicket(token, { subject: "Big outage" });
    const child1 = await createTicket(token, { subject: "Affected 1" });
    const child2 = await createTicket(token, { subject: "Affected 2" });

    const res = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/tickets/${parent.id}/promote`,
      headers: authHeader(token),
      payload: { child_ticket_ids: [child1.id, child2.id] },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().child_results.every((r: any) => r.ok)).toBe(true);

    const detail = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/incidents/${parent.id}`,
      headers: authHeader(token),
    });
    expect(detail.json().data.children).toHaveLength(2);
  });

  it("promote on already-outage ticket returns 400", async () => {
    const token = await asOperator();
    const incident = (await createIncident(token)).json().data;
    const res = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/tickets/${incident.id}/promote`,
      headers: authHeader(token),
      payload: {},
    });
    expect(res.statusCode).toBe(400);
  });
});

describe("tickets -- parent + children_count fields", () => {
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

  async function asOperator(): Promise<string> {
    await createUserDirect(ctx.db, { email: "op@example.com", password: PASSWORD, role: "operator" });
    return loginToken(ctx.app, "op@example.com", PASSWORD);
  }

  it("GET /tickets/:id returns parent=null and children_count=0 for standalone ticket", async () => {
    const token = await asOperator();
    const createRes = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/tickets",
      headers: authHeader(token),
      payload: { type: "support", source: "phone", subject: "Standalone" },
    });
    const id = createRes.json().data.id;
    const res = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/tickets/${id}`,
      headers: authHeader(token),
    });
    const data = res.json().data;
    expect(data.parent).toBeNull();
    expect(data.children_count).toBe(0);
  });

  it("GET /tickets/:id returns parent object when ticket has a parent", async () => {
    const token = await asOperator();
    // Create outage (incident)
    const incidentRes = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/incidents",
      headers: authHeader(token),
      payload: { subject: "Town-wide outage" },
    });
    const incident = incidentRes.json().data;

    // Create child ticket
    const childRes = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/tickets",
      headers: authHeader(token),
      payload: { type: "support", source: "phone", subject: "Affected customer" },
    });
    const child = childRes.json().data;

    // Link child
    await ctx.app.inject({
      method: "POST",
      url: `/api/v1/incidents/${incident.id}/link`,
      headers: authHeader(token),
      payload: { child_ticket_id: child.id },
    });

    // Check child ticket detail
    const res = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/tickets/${child.id}`,
      headers: authHeader(token),
    });
    const data = res.json().data;
    expect(data.parent).not.toBeNull();
    expect(data.parent.id).toBe(incident.id);
    expect(data.parent.ticket_number).toBe(incident.ticket_number);
    expect(data.parent.status).toBeDefined();
    expect(data.children_count).toBe(0);

    // Check incident ticket detail shows children_count
    const incRes = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/tickets/${incident.id}`,
      headers: authHeader(token),
    });
    expect(incRes.json().data.children_count).toBe(1);
  });
});
