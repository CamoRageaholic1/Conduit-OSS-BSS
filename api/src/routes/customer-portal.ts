/**
 * Customer-scoped data routes.
 *
 * All routes require authenticate + requireCustomer. Every query
 * filters by request.customerAccountId -- path params are never
 * trusted for scoping.
 *
 *   GET  /customer/account
 *   GET  /customer/invoices?status=
 *   GET  /customer/invoices/:id
 *   POST /customer/invoices/:id/checkout
 *   GET  /customer/subscriptions
 *   GET  /customer/service-status
 *   GET  /customer/tickets
 *   POST /customer/tickets
 *   GET  /customer/tickets/:id
 *   POST /customer/tickets/:id/comments
 */

import type { FastifyInstance } from "fastify";

import { requireCustomer } from "../auth-guards.js";
import { stripe } from "../services/stripe.js";
import {
  customerCreateTicketSchema,
  customerAddCommentSchema,
} from "../schemas.js";

const ALLOWED_TICKET_TYPES = ["support", "billing_question", "outage_report"] as const;

export async function customerPortalRoutes(app: FastifyInstance) {
  const db = (app as any).db;
  const authenticate = (app as any).authenticate;

  // ── GET /customer/account ───────────────────
  app.get(
    "/customer/account",
    { onRequest: [authenticate, requireCustomer] },
    async (request) => {
      const accountId = request.customerAccountId!;

      const r = await db.query(
        `SELECT a.id, a.account_number, a.status, a.billing_day,
                COALESCE(SUM(i.balance_cents) FILTER (WHERE i.status NOT IN ('paid','void','written_off')), 0) AS balance_cents,
                sl.address_line1, sl.city, sl.state, sl.zip,
                c.first_name, c.last_name, c.email AS contact_email, c.phone AS contact_phone
           FROM account a
           LEFT JOIN service_location sl ON sl.id = a.service_location_id
           LEFT JOIN contact c ON c.account_id = a.id AND c.is_primary = true
           LEFT JOIN invoice i ON i.account_id = a.id
          WHERE a.id = $1
          GROUP BY a.id, sl.address_line1, sl.city, sl.state, sl.zip,
                   c.first_name, c.last_name, c.email, c.phone`,
        [accountId],
      );

      return { data: r.rows[0] ?? null };
    },
  );

  // ── GET /customer/invoices ──────────────────
  app.get(
    "/customer/invoices",
    { onRequest: [authenticate, requireCustomer] },
    async (request) => {
      const accountId = request.customerAccountId!;
      const { status } = request.query as { status?: string };

      const params: unknown[] = [accountId];
      let sql = `SELECT id, invoice_number, status, period_start, period_end,
                        due_date, subtotal_cents, tax_cents, total_cents,
                        balance_cents, paid_at, created_at
                   FROM invoice
                  WHERE account_id = $1`;
      if (status) {
        sql += ` AND status = $2`;
        params.push(status);
      }
      sql += " ORDER BY due_date DESC LIMIT 50";

      const r = await db.query(sql, params);
      return { data: r.rows, count: r.rowCount };
    },
  );

  // ── GET /customer/invoices/:id ──────────────
  app.get(
    "/customer/invoices/:id",
    { onRequest: [authenticate, requireCustomer] },
    async (request, reply) => {
      const accountId = request.customerAccountId!;
      const { id } = request.params as { id: string };

      const r = await db.query(
        `SELECT i.*,
                json_agg(jsonb_build_object(
                  'id', il.id, 'description', il.description,
                  'quantity', il.quantity, 'unit_price_cents', il.unit_price_cents,
                  'total_cents', il.total_cents
                ) ORDER BY il.id) FILTER (WHERE il.id IS NOT NULL) AS line_items
           FROM invoice i
           LEFT JOIN invoice_line il ON il.invoice_id = i.id
          WHERE i.id = $1
          GROUP BY i.id`,
        [id],
      );

      if (r.rowCount === 0) return reply.notFound("Invoice not found");
      const invoice = r.rows[0];
      if (invoice.account_id !== accountId) return reply.notFound("Invoice not found");

      return { data: invoice };
    },
  );

  // ── POST /customer/invoices/:id/checkout ────
  app.post(
    "/customer/invoices/:id/checkout",
    { onRequest: [authenticate, requireCustomer] },
    async (request, reply) => {
      const accountId = request.customerAccountId!;
      const { id } = request.params as { id: string };

      const r = await db.query(
        `SELECT i.id, i.account_id, i.total_cents, i.balance_cents, i.status,
                a.stripe_customer_id
           FROM invoice i
           JOIN account a ON a.id = i.account_id
          WHERE i.id = $1`,
        [id],
      );
      if (r.rowCount === 0) return reply.notFound("Invoice not found");
      const inv = r.rows[0];
      if (inv.account_id !== accountId) return reply.notFound("Invoice not found");
      if (inv.status === "paid") return reply.badRequest("Invoice is already paid");

      const lineItems = await db.query(
        `SELECT description, quantity, unit_price_cents, total_cents
           FROM invoice_line WHERE invoice_id = $1`,
        [id],
      );

      const stripeLineItems = lineItems.rows.length > 0
        ? lineItems.rows.map((l: any) => ({
            price_data: {
              currency: "usd",
              product_data: { name: l.description },
              unit_amount: l.unit_price_cents,
            },
            quantity: l.quantity,
          }))
        : [{
            price_data: {
              currency: "usd",
              product_data: { name: `Invoice payment` },
              unit_amount: inv.total_cents,
            },
            quantity: 1,
          }];

      const session = await stripe.checkout.sessions.create({
        mode: "payment",
        line_items: stripeLineItems,
        success_url: `/customer/invoices/${id}?paid=1`,
        cancel_url: `/customer/invoices/${id}`,
        ...(inv.stripe_customer_id ? { customer: inv.stripe_customer_id } : {}),
        metadata: {
          conduit_invoice_id: id,
          conduit_account_id: accountId,
        },
      });

      return { data: { url: session.url } };
    },
  );

  // ── GET /customer/subscriptions ─────────────
  app.get(
    "/customer/subscriptions",
    { onRequest: [authenticate, requireCustomer] },
    async (request) => {
      const accountId = request.customerAccountId!;

      const r = await db.query(
        `SELECT s.id, p.name AS product_name, s.status,
                p.billing_period, s.started_at, s.quantity,
                COALESCE(s.override_price_cents, p.price_cents) AS price_cents
           FROM subscription s
           JOIN product p ON p.id = s.product_id
          WHERE s.account_id = $1 AND s.status = 'active'
          ORDER BY s.started_at`,
        [accountId],
      );

      return { data: r.rows, count: r.rowCount };
    },
  );

  // ── GET /customer/service-status ────────────
  app.get(
    "/customer/service-status",
    { onRequest: [authenticate, requireCustomer] },
    async (request) => {
      const accountId = request.customerAccountId!;

      const acct = await db.query(
        `SELECT status FROM account WHERE id = $1`,
        [accountId],
      );
      const accountStatus: string = acct.rows[0]?.status ?? "unknown";

      // Check for active outage ticket linked to this account
      const outage = await db.query(
        `SELECT id, subject FROM ticket
          WHERE account_id = $1
            AND type = 'outage'
            AND status NOT IN ('resolved','closed')
          ORDER BY opened_at DESC
          LIMIT 1`,
        [accountId],
      );

      // Check for upcoming dispatch in the next 7 days
      const dispatch = await db.query(
        `SELECT da.scheduled_start
           FROM dispatch_assignment da
           JOIN ticket t ON t.id = da.ticket_id
          WHERE t.account_id = $1
            AND da.status = 'scheduled'
            AND da.scheduled_start BETWEEN now() AND now() + interval '7 days'
          ORDER BY da.scheduled_start
          LIMIT 1`,
        [accountId],
      );

      let status: string;
      let detail: string;

      if (accountStatus === "suspended") {
        status = "suspended";
        detail = "Your service is currently suspended. Please contact us to restore it.";
      } else if (outage.rowCount && outage.rowCount > 0) {
        status = "outage";
        detail = `We're aware of an outage affecting your service: ${outage.rows[0].subject}`;
      } else if (dispatch.rowCount && dispatch.rowCount > 0) {
        status = "install_scheduled";
        detail = `A technician visit is scheduled for ${new Date(dispatch.rows[0].scheduled_start).toLocaleDateString()}`;
      } else if (accountStatus === "active") {
        status = "active";
        detail = "Your service is active and working normally.";
      } else {
        status = accountStatus;
        detail = `Account status: ${accountStatus}`;
      }

      return { data: { status, detail } };
    },
  );

  // ── GET /customer/tickets ───────────────────
  app.get(
    "/customer/tickets",
    { onRequest: [authenticate, requireCustomer] },
    async (request) => {
      const accountId = request.customerAccountId!;

      const r = await db.query(
        `SELECT id, ticket_number, type, status, priority, subject, opened_at, updated_at
           FROM ticket
          WHERE account_id = $1
          ORDER BY opened_at DESC
          LIMIT 50`,
        [accountId],
      );

      return { data: r.rows, count: r.rowCount };
    },
  );

  // ── POST /customer/tickets ──────────────────
  app.post(
    "/customer/tickets",
    { schema: customerCreateTicketSchema, onRequest: [authenticate, requireCustomer] },
    async (request, reply) => {
      const accountId = request.customerAccountId!;
      const payload = (request as any).user as { email: string };
      const body = request.body as any;

      if (!ALLOWED_TICKET_TYPES.includes(body.type)) {
        return reply.badRequest(
          `Ticket type must be one of: ${ALLOWED_TICKET_TYPES.join(", ")}`,
        );
      }

      const seq = await db.query("SELECT nextval('ticket_number_seq') AS n");
      const n = seq.rows[0].n;
      const now = new Date();
      const yyyymm = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
      const ticketNumber = `TKT-${yyyymm}-${String(n).padStart(6, "0")}`;

      const r = await db.query(
        `INSERT INTO ticket (
              ticket_number, account_id, type, status, priority,
              source, subject, description,
              sla_response_due, sla_resolution_due,
              opened_by, opened_at)
         VALUES ($1, $2, $3, 'new', $4,
                 'portal', $5, $6,
                 now() + interval '4 hours', now() + interval '48 hours',
                 $7, now())
         RETURNING *`,
        [
          ticketNumber,
          accountId,
          body.type,
          body.priority ?? "normal",
          body.subject,
          body.description ?? null,
          payload.email,
        ],
      );

      return reply.status(201).send({ data: r.rows[0] });
    },
  );

  // ── GET /customer/tickets/:id ───────────────
  app.get(
    "/customer/tickets/:id",
    { onRequest: [authenticate, requireCustomer] },
    async (request, reply) => {
      const accountId = request.customerAccountId!;
      const { id } = request.params as { id: string };

      const r = await db.query(
        `SELECT * FROM ticket WHERE id = $1`,
        [id],
      );
      if (r.rowCount === 0) return reply.notFound("Ticket not found");
      const ticket = r.rows[0];
      if (ticket.account_id !== accountId) return reply.notFound("Ticket not found");

      const comments = await db.query(
        `SELECT id, author, body, created_at
           FROM ticket_comment
          WHERE ticket_id = $1 AND is_customer_visible = true
          ORDER BY created_at`,
        [id],
      );

      return { data: { ...ticket, comments: comments.rows } };
    },
  );

  // ── POST /customer/tickets/:id/comments ─────
  app.post(
    "/customer/tickets/:id/comments",
    { schema: customerAddCommentSchema, onRequest: [authenticate, requireCustomer] },
    async (request, reply) => {
      const accountId = request.customerAccountId!;
      const { id } = request.params as { id: string };
      const payload = (request as any).user as { email: string };
      const { body: commentBody } = request.body as { body: string };

      const r = await db.query(`SELECT account_id, status FROM ticket WHERE id = $1`, [id]);
      if (r.rowCount === 0) return reply.notFound("Ticket not found");
      const ticket = r.rows[0];
      if (ticket.account_id !== accountId) return reply.notFound("Ticket not found");

      const inserted = await db.query(
        `INSERT INTO ticket_comment (ticket_id, author, body, is_customer_visible)
         VALUES ($1, $2, $3, true)
         RETURNING *`,
        [id, payload.email, commentBody],
      );

      // Bump ticket to pending-customer-response status if currently resolved/closed
      if (["resolved", "closed"].includes(ticket.status)) {
        await db.query(
          `UPDATE ticket SET status = 'reopened', updated_at = now() WHERE id = $1`,
          [id],
        );
      }

      return reply.status(201).send({ data: inserted.rows[0] });
    },
  );
}
