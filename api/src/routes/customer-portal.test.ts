import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import {
  authHeader,
  closeTestApp,
  createCustomerUserDirect,
  createTestApp,
  createUserDirect,
  customerLoginToken,
  resetDb,
} from "../test-helpers/helpers.js";

const PASSWORD = "Test-portal-12";

describe("customer portal routes", () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;

  beforeAll(async () => { ctx = await createTestApp(); });
  afterAll(async () => { await closeTestApp(ctx.app, ctx.db); });
  afterEach(async () => { await resetDb(ctx.db); });

  async function makeAccount(num: string): Promise<string> {
    const r = await ctx.db.query(
      `INSERT INTO account (account_number, account_type, status)
       VALUES ($1, 'residential', 'active') RETURNING id`,
      [num],
    );
    return r.rows[0].id;
  }

  async function makeCustomer(accountId: string, email: string): Promise<string> {
    await createCustomerUserDirect(ctx.db, {
      account_id: accountId,
      email,
      password: PASSWORD,
    });
    return customerLoginToken(ctx.app, email, PASSWORD);
  }

  // ── auth required ──────────────────────────────────────────────────

  it("GET /customer/account 401 without token", async () => {
    const res = await ctx.app.inject({ method: "GET", url: "/api/v1/customer/account" });
    expect(res.statusCode).toBe(401);
  });

  it("operator token rejected on portal route (403)", async () => {
    await createUserDirect(ctx.db, { email: "op@example.com", password: PASSWORD, role: "operator" });
    const opRes = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: "op@example.com", password: PASSWORD },
    });
    const opToken = opRes.json<{ data: { token: string } }>().data.token;

    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/customer/account",
      headers: authHeader(opToken),
    });
    expect(res.statusCode).toBe(403);
  });

  // ── account summary ────────────────────────────────────────────────

  it("GET /customer/account returns account summary", async () => {
    const accountId = await makeAccount("ACC-P-001");
    const token = await makeCustomer(accountId, "p1@example.com");

    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/customer/account",
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ data: { account_number: string } }>();
    expect(body.data.account_number).toBe("ACC-P-001");
  });

  // ── invoice scoping ────────────────────────────────────────────────

  it("GET /customer/invoices only returns own invoices", async () => {
    const accountId = await makeAccount("ACC-P-002");
    const otherAccountId = await makeAccount("ACC-P-003");
    const token = await makeCustomer(accountId, "p2@example.com");

    // Insert an invoice for the other account
    await ctx.db.query(
      `INSERT INTO invoice (account_id, invoice_number, subtotal_cents, tax_cents, total_cents,
                            balance_cents, period_start, period_end, due_date, status)
       VALUES ($1, 'INV-OTHER-001', 1000, 0, 1000, 1000,
               '2026-05-01', '2026-05-31', '2026-06-01', 'issued')`,
      [otherAccountId],
    );

    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/customer/invoices",
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ data: unknown[]; count: number }>();
    expect(body.count).toBe(0);
  });

  it("GET /customer/invoices/:id 404 for another account's invoice", async () => {
    const accountId = await makeAccount("ACC-P-004");
    const otherAccountId = await makeAccount("ACC-P-005");
    const token = await makeCustomer(accountId, "p4@example.com");

    const inv = await ctx.db.query(
      `INSERT INTO invoice (account_id, invoice_number, subtotal_cents, tax_cents, total_cents,
                            balance_cents, period_start, period_end, due_date, status)
       VALUES ($1, 'INV-OTHER-002', 1000, 0, 1000, 1000,
               '2026-05-01', '2026-05-31', '2026-06-01', 'issued')
       RETURNING id`,
      [otherAccountId],
    );

    const res = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/customer/invoices/${inv.rows[0].id}`,
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(404);
  });

  // ── ticket scoping ─────────────────────────────────────────────────

  it("GET /customer/tickets only returns own tickets", async () => {
    const accountId = await makeAccount("ACC-P-006");
    const otherAccountId = await makeAccount("ACC-P-007");
    const token = await makeCustomer(accountId, "p6@example.com");

    await ctx.db.query(
      `INSERT INTO ticket (ticket_number, account_id, type, status, priority, source, subject,
                           sla_response_due, sla_resolution_due, opened_by, opened_at)
       VALUES ('TKT-2026-001', $1, 'support', 'new', 'normal', 'portal', 'Test',
               now() + interval '4h', now() + interval '48h', 'other@example.com', now())`,
      [otherAccountId],
    );

    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/customer/tickets",
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ count: number }>();
    expect(body.count).toBe(0);
  });

  it("POST /customer/tickets forces account_id from JWT", async () => {
    const accountId = await makeAccount("ACC-P-008");
    const token = await makeCustomer(accountId, "p8@example.com");

    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/customer/tickets",
      headers: authHeader(token),
      payload: { type: "support", subject: "My internet is slow" },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json<{ data: { account_id: string; source: string } }>();
    expect(body.data.account_id).toBe(accountId);
    expect(body.data.source).toBe("portal");
  });

  it("POST /customer/tickets rejects disallowed type", async () => {
    const accountId = await makeAccount("ACC-P-009");
    const token = await makeCustomer(accountId, "p9@example.com");

    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/customer/tickets",
      headers: authHeader(token),
      payload: { type: "internal", subject: "Operator only" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("GET /customer/tickets/:id only returns customer-visible comments", async () => {
    const accountId = await makeAccount("ACC-P-010");
    const token = await makeCustomer(accountId, "p10@example.com");

    const ticketRes = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/customer/tickets",
      headers: authHeader(token),
      payload: { type: "support", subject: "Help me" },
    });
    const ticketId = ticketRes.json<{ data: { id: string } }>().data.id;

    // Insert one visible comment and one internal comment
    await ctx.db.query(
      `INSERT INTO ticket_comment (ticket_id, author, body, is_customer_visible)
       VALUES ($1, 'agent@example.com', 'We are on it', true),
              ($1, 'agent@example.com', 'Internal note', false)`,
      [ticketId],
    );

    const res = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/customer/tickets/${ticketId}`,
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ data: { comments: unknown[] } }>();
    expect(body.data.comments).toHaveLength(1);
  });

  it("GET /customer/tickets/:id 404 for another account's ticket", async () => {
    const accountId = await makeAccount("ACC-P-011");
    const otherAccountId = await makeAccount("ACC-P-012");
    const token = await makeCustomer(accountId, "p11@example.com");

    const tkt = await ctx.db.query(
      `INSERT INTO ticket (ticket_number, account_id, type, status, priority, source, subject,
                           sla_response_due, sla_resolution_due, opened_by, opened_at)
       VALUES ('TKT-2026-002', $1, 'support', 'new', 'normal', 'portal', 'Other acct',
               now() + interval '4h', now() + interval '48h', 'other@example.com', now())
       RETURNING id`,
      [otherAccountId],
    );

    const res = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/customer/tickets/${tkt.rows[0].id}`,
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(404);
  });

  // ── service status ─────────────────────────────────────────────────

  it("GET /customer/service-status returns active for active account", async () => {
    const accountId = await makeAccount("ACC-P-013");
    const token = await makeCustomer(accountId, "p13@example.com");

    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/customer/service-status",
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ data: { status: string } }>();
    expect(body.data.status).toBe("active");
  });
});
