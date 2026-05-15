/**
 * Dispatch API tests.
 *
 * Covers:
 *   - 401 without token
 *   - operator can dispatch; read_only cannot
 *   - state machine: scheduled→en_route→on_site→completed with timestamps
 *   - illegal transition returns 422
 *   - overlap detection returns 409
 *   - reassign re-validates overlap
 *   - completed transition appends ticket_comment
 *   - dispatch board filters by date/technician/status
 *   - no_show → scheduled rebook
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

describe("dispatch", () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;

  beforeAll(async () => { ctx = await createTestApp(); });
  afterAll(async () => { await closeTestApp(ctx.app, ctx.db); });
  afterEach(async () => { await resetDb(ctx.db); });

  async function asOperator(email = "op@example.com"): Promise<string> {
    await createUserDirect(ctx.db, { email, password: PASSWORD, role: "operator" });
    return loginToken(ctx.app, email, PASSWORD);
  }

  async function createTech(token: string, employeeNumber = "EMP-001") {
    const res = await ctx.app.inject({
      method: "POST", url: "/api/v1/technicians", headers: authHeader(token),
      payload: {
        employee_number: employeeNumber,
        first_name: "Jane", last_name: "Smith",
        skills: ["fiber_splice"],
      },
    });
    return res.json().data;
  }

  async function createTicket(token: string) {
    const res = await ctx.app.inject({
      method: "POST", url: "/api/v1/tickets", headers: authHeader(token),
      payload: { type: "install_request", source: "phone", subject: "New fiber install" },
    });
    return res.json().data;
  }

  function window(startHour: number, endHour: number) {
    const base = "2030-06-01T";
    const pad = (n: number) => String(n).padStart(2, "0");
    return {
      scheduled_start: `${base}${pad(startHour)}:00:00Z`,
      scheduled_end: `${base}${pad(endHour)}:00:00Z`,
    };
  }

  async function dispatch(token: string, ticketId: string, techId: string, win = window(9, 11)) {
    return ctx.app.inject({
      method: "POST", url: `/api/v1/tickets/${ticketId}/dispatch`, headers: authHeader(token),
      payload: { technician_id: techId, ...win },
    });
  }

  it("401s without a token", async () => {
    const res = await ctx.app.inject({ method: "GET", url: "/api/v1/dispatch" });
    expect(res.statusCode).toBe(401);
  });

  it("read_only cannot create a dispatch", async () => {
    const opToken = await asOperator("op2@example.com");
    const tech = await createTech(opToken, "EMP-X");
    const ticket = await createTicket(opToken);

    await createUserDirect(ctx.db, { email: "ro@example.com", password: PASSWORD, role: "read_only" });
    const roToken = await loginToken(ctx.app, "ro@example.com", PASSWORD);

    const res = await dispatch(roToken, ticket.id, tech.id);
    expect(res.statusCode).toBe(403);
  });

  it("operator dispatches a technician to a ticket", async () => {
    const token = await asOperator();
    const tech = await createTech(token);
    const ticket = await createTicket(token);
    expect(ticket.status).toBe("new");

    const res = await dispatch(token, ticket.id, tech.id);
    expect(res.statusCode).toBe(201);
    expect(res.json().data.status).toBe("scheduled");

    // ticket auto-bumped to assigned
    const ticketRes = await ctx.app.inject({
      method: "GET", url: `/api/v1/tickets/${ticket.id}`, headers: authHeader(token),
    });
    expect(ticketRes.json().data.status).toBe("assigned");
  });

  it("state machine: scheduled→en_route→on_site→completed lands timestamps", async () => {
    const token = await asOperator();
    const tech = await createTech(token);
    const ticket = await createTicket(token);
    const created = (await dispatch(token, ticket.id, tech.id)).json().data;
    const aId = created.id;

    const steps: Array<{ to: string; tsField: string | null }> = [
      { to: "en_route", tsField: "en_route_at" },
      { to: "on_site", tsField: "arrived_at" },
      { to: "completed", tsField: "completed_at" },
    ];
    for (const { to, tsField } of steps) {
      const res = await ctx.app.inject({
        method: "POST", url: `/api/v1/dispatch/${aId}/transition`, headers: authHeader(token),
        payload: { to },
      });
      expect(res.statusCode).toBe(200);
      if (tsField) expect(res.json().data[tsField]).not.toBeNull();
    }
  });

  it("illegal transition returns 422", async () => {
    const token = await asOperator();
    const tech = await createTech(token);
    const ticket = await createTicket(token);
    const aId = (await dispatch(token, ticket.id, tech.id)).json().data.id;

    const res = await ctx.app.inject({
      method: "POST", url: `/api/v1/dispatch/${aId}/transition`, headers: authHeader(token),
      payload: { to: "completed" },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().message).toMatch(/scheduled.*completed/);
  });

  it("overlap detection returns 409 for same tech with overlapping windows", async () => {
    const token = await asOperator();
    const tech = await createTech(token);
    const t1 = await createTicket(token);
    const t2 = (await ctx.app.inject({
      method: "POST", url: "/api/v1/tickets", headers: authHeader(token),
      payload: { type: "install_request", source: "phone", subject: "Second install" },
    })).json().data;

    await dispatch(token, t1.id, tech.id, window(9, 11));
    const res = await dispatch(token, t2.id, tech.id, window(10, 12));
    expect(res.statusCode).toBe(409);
  });

  it("non-overlapping windows on same tech are allowed", async () => {
    const token = await asOperator();
    const tech = await createTech(token);
    const t1 = await createTicket(token);
    const t2 = (await ctx.app.inject({
      method: "POST", url: "/api/v1/tickets", headers: authHeader(token),
      payload: { type: "install_request", source: "phone", subject: "Second install" },
    })).json().data;

    await dispatch(token, t1.id, tech.id, window(9, 11));
    const res = await dispatch(token, t2.id, tech.id, window(11, 13));
    expect(res.statusCode).toBe(201);
  });

  it("reassigning to a different tech re-validates overlap", async () => {
    const token = await asOperator();
    const tech1 = await createTech(token, "EMP-001");
    const tech2 = await createTech(token, "EMP-002");
    const t1 = await createTicket(token);
    const t2 = (await ctx.app.inject({
      method: "POST", url: "/api/v1/tickets", headers: authHeader(token),
      payload: { type: "install_request", source: "phone", subject: "Second" },
    })).json().data;

    // tech2 is busy 9-11
    await dispatch(token, t1.id, tech2.id, window(9, 11));
    // create assignment for tech1 9-11
    const a2 = (await dispatch(token, t2.id, tech1.id, window(9, 11))).json().data;

    // try to reassign a2 to tech2 -- should 409
    const res = await ctx.app.inject({
      method: "PATCH", url: `/api/v1/dispatch/${a2.id}`, headers: authHeader(token),
      payload: { technician_id: tech2.id },
    });
    expect(res.statusCode).toBe(409);
  });

  it("completed transition appends a ticket_comment", async () => {
    const token = await asOperator();
    const tech = await createTech(token);
    const ticket = await createTicket(token);
    const aId = (await dispatch(token, ticket.id, tech.id)).json().data.id;

    for (const to of ["en_route", "on_site"] as const) {
      await ctx.app.inject({
        method: "POST", url: `/api/v1/dispatch/${aId}/transition`, headers: authHeader(token),
        payload: { to },
      });
    }
    await ctx.app.inject({
      method: "POST", url: `/api/v1/dispatch/${aId}/transition`, headers: authHeader(token),
      payload: { to: "completed", note: "All done, customer happy." },
    });

    const detail = await ctx.app.inject({
      method: "GET", url: `/api/v1/tickets/${ticket.id}`, headers: authHeader(token),
    });
    const comments = detail.json().data.comments;
    expect(comments.length).toBeGreaterThan(0);
    const dispatchComment = comments.find((c: any) => c.body.includes("Tech completed dispatch"));
    expect(dispatchComment).toBeDefined();
    expect(dispatchComment.body).toContain("All done, customer happy.");
    expect(dispatchComment.is_customer_visible).toBe(false);
  });

  it("dispatch board filters by date", async () => {
    const token = await asOperator();
    const tech = await createTech(token);
    const ticket = await createTicket(token);
    await dispatch(token, ticket.id, tech.id, window(9, 11));

    const res = await ctx.app.inject({
      method: "GET", url: "/api/v1/dispatch?date=2030-06-01", headers: authHeader(token),
    });
    expect(res.statusCode).toBe(200);
    expect((res.json() as { data: any[] }).data.length).toBe(1);

    const otherDay = await ctx.app.inject({
      method: "GET", url: "/api/v1/dispatch?date=2030-06-02", headers: authHeader(token),
    });
    expect((otherDay.json() as { data: any[] }).data.length).toBe(0);
  });

  it("dispatch board filters by technician", async () => {
    const token = await asOperator();
    const tech1 = await createTech(token, "EMP-001");
    const tech2 = await createTech(token, "EMP-002");
    const t1 = await createTicket(token);
    const t2 = (await ctx.app.inject({
      method: "POST", url: "/api/v1/tickets", headers: authHeader(token),
      payload: { type: "install_request", source: "phone", subject: "Second" },
    })).json().data;

    await dispatch(token, t1.id, tech1.id, window(9, 11));
    await dispatch(token, t2.id, tech2.id, window(13, 15));

    const res = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/dispatch?date=2030-06-01&technician_id=${tech1.id}`,
      headers: authHeader(token),
    });
    expect((res.json() as { data: any[] }).data).toHaveLength(1);
    expect(res.json().data[0].technician_id).toBe(tech1.id);
  });

  it("dispatch board filters by status", async () => {
    const token = await asOperator();
    const tech = await createTech(token);
    const ticket = await createTicket(token);
    const aId = (await dispatch(token, ticket.id, tech.id, window(9, 11))).json().data.id;

    // Cancel the assignment
    await ctx.app.inject({
      method: "POST", url: `/api/v1/dispatch/${aId}/transition`, headers: authHeader(token),
      payload: { to: "cancelled" },
    });

    const scheduled = await ctx.app.inject({
      method: "GET", url: "/api/v1/dispatch?date=2030-06-01&status=scheduled", headers: authHeader(token),
    });
    expect((scheduled.json() as { data: any[] }).data).toHaveLength(0);

    const cancelled = await ctx.app.inject({
      method: "GET", url: "/api/v1/dispatch?date=2030-06-01&status=cancelled", headers: authHeader(token),
    });
    expect((cancelled.json() as { data: any[] }).data).toHaveLength(1);
  });

  it("no_show → scheduled rebook clears timestamps", async () => {
    const token = await asOperator();
    const tech = await createTech(token);
    const ticket = await createTicket(token);
    const aId = (await dispatch(token, ticket.id, tech.id)).json().data.id;

    await ctx.app.inject({
      method: "POST", url: `/api/v1/dispatch/${aId}/transition`, headers: authHeader(token),
      payload: { to: "en_route" },
    });
    await ctx.app.inject({
      method: "POST", url: `/api/v1/dispatch/${aId}/transition`, headers: authHeader(token),
      payload: { to: "no_show" },
    });
    const rebook = await ctx.app.inject({
      method: "POST", url: `/api/v1/dispatch/${aId}/transition`, headers: authHeader(token),
      payload: { to: "scheduled" },
    });
    expect(rebook.statusCode).toBe(200);
    expect(rebook.json().data.status).toBe("scheduled");
    expect(rebook.json().data.en_route_at).toBeNull();
  });

  it("GET /dispatch/:id returns embedded ticket and technician info", async () => {
    const token = await asOperator();
    const tech = await createTech(token);
    const ticket = await createTicket(token);
    const aId = (await dispatch(token, ticket.id, tech.id)).json().data.id;

    const res = await ctx.app.inject({
      method: "GET", url: `/api/v1/dispatch/${aId}`, headers: authHeader(token),
    });
    expect(res.statusCode).toBe(200);
    const d = res.json().data;
    expect(d.ticket_subject).toBe("New fiber install");
    expect(d.last_name).toBe("Smith");
  });
});
