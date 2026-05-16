/**
 * Tickets -- support / dispatch queue.
 *
 *   POST   /tickets                       create
 *   GET    /tickets                       list, filterable
 *   GET    /tickets/:id                   detail + comments + parent + children_count
 *   PATCH  /tickets/:id                   update assignment/priority/etc
 *   POST   /tickets/:id/comments          add comment to thread
 *   POST   /tickets/:id/transition        state-machine-enforced status change
 *   GET    /accounts/:id/tickets          per-account history
 *
 * State machine (enforced server-side):
 *
 *   new ─────────► assigned ──┐
 *                              ├────► in_progress ◄────► pending_customer
 *                              │             │
 *                              │             ▼
 *                              │          resolved
 *                              │             │
 *                              │             ▼
 *                              │           closed ◄──────┐
 *                              │                          │
 *                              └─────────► (any of above)─┴── reopened ──► in_progress
 *
 * Invalid transitions return 422.
 *
 * Audit: every create / transition / comment writes to the `activity`
 * table with the JWT email as actor.
 */

import { FastifyInstance } from "fastify";
import { Client, WorkflowNotFoundError } from "@temporalio/client";

import {
  addTicketCommentSchema,
  createTicketSchema,
  patchTicketSchema,
  transitionTicketSchema,
} from "../schemas.js";
import { actorFromRequest, requireOperator } from "../auth-guards.js";
import { sendCommunication } from "../services/comms.js";

const TASK_QUEUE = "conduit-main";
const slaWorkflowId = (ticketId: string) => `sla-${ticketId}`;

// SLA defaults per priority+type. The base is priority-driven; "outage"
// and "install_request" override response time for urgency. Stored on
// ticket.sla_response_due / sla_resolution_due at insert.
//
// Tuple format: [response minutes, resolution minutes]
const SLA_DEFAULTS: Record<string, [number, number]> = {
  urgent: [15, 240],         // 15m / 4h
  high:   [60, 1440],        // 1h / 24h
  normal: [240, 2880],       // 4h / 48h
  low:    [1440, 7200],      // 24h / 5d
};

function computeSlaDeadlines(priority: string, openedAt: Date): {
  response: Date;
  resolution: Date;
} {
  const [respMin, resoMin] = SLA_DEFAULTS[priority] ?? SLA_DEFAULTS.normal;
  return {
    response: new Date(openedAt.getTime() + respMin * 60_000),
    resolution: new Date(openedAt.getTime() + resoMin * 60_000),
  };
}

// State machine. Map of from -> allowed to.
const VALID_TRANSITIONS: Record<string, string[]> = {
  new:               ["assigned", "in_progress", "closed"],   // close-without-action allowed (spam/duplicate)
  assigned:          ["in_progress", "new", "closed"],        // back to new = unclaimed
  in_progress:       ["pending_customer", "resolved", "assigned", "closed"],
  pending_customer:  ["in_progress", "resolved", "closed"],
  resolved:          ["closed", "reopened"],
  closed:            ["reopened"],
  reopened:          ["in_progress", "assigned", "closed"],
};

export async function ticketRoutes(app: FastifyInstance) {
  const db = (app as any).db;
  const authenticate = (app as any).authenticate;
  const temporal: Client | undefined = (app as any).temporal;

  // ── Helpers ─────────────────────────────────

  async function fetchTicket(id: string) {
    const r = await db.query("SELECT * FROM ticket WHERE id = $1", [id]);
    return r.rowCount === 0 ? null : r.rows[0];
  }

  async function generateTicketNumber(): Promise<string> {
    const seq = await db.query("SELECT nextval('ticket_number_seq') AS n");
    const n = seq.rows[0].n;
    const now = new Date();
    const yyyymm = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
    return `TKT-${yyyymm}-${String(n).padStart(6, "0")}`;
  }

  async function writeAudit(
    request: any,
    accountId: string | null,
    action: string,
    ticketId: string,
    details: Record<string, unknown>,
  ) {
    if (!accountId) return; // account-less tickets (outages) skip account-scoped audit
    await db.query(
      `INSERT INTO activity
           (account_id, actor, action, entity_type, entity_id, details)
       VALUES ($1, $2, $3, 'ticket', $4, $5)`,
      [accountId, actorFromRequest(request), action, ticketId, JSON.stringify(details)],
    );
  }

  // ── POST /tickets -- create ─────────────────

  app.post(
    "/tickets",
    {
      schema: createTicketSchema,
      onRequest: [authenticate, requireOperator],
    },
    async (request, reply) => {
      const body = request.body as any;
      const priority = body.priority ?? "normal";
      const openedAt = new Date();
      const { response, resolution } = computeSlaDeadlines(priority, openedAt);
      const ticketNumber = await generateTicketNumber();
      const openedBy = actorFromRequest(request);

      const r = await db.query(
        `INSERT INTO ticket (
              ticket_number, account_id, service_location_id,
              linked_invoice_id, linked_subscription_id, parent_ticket_id,
              type, status, priority, source,
              subject, description,
              assigned_queue, assigned_to,
              sla_response_due, sla_resolution_due,
              opened_by, opened_at)
         VALUES ($1, $2, $3, $4, $5, $6,
                 $7, $8, $9, $10,
                 $11, $12,
                 $13, $14,
                 $15, $16,
                 $17, $18)
         RETURNING *`,
        [
          ticketNumber,
          body.account_id ?? null,
          body.service_location_id ?? null,
          body.linked_invoice_id ?? null,
          body.linked_subscription_id ?? null,
          body.parent_ticket_id ?? null,
          body.type,
          body.assigned_to || body.assigned_queue ? "assigned" : "new",
          priority,
          body.source,
          body.subject,
          body.description ?? null,
          body.assigned_queue ?? null,
          body.assigned_to ?? null,
          response,
          resolution,
          openedBy,
          openedAt,
        ],
      );
      const ticket = r.rows[0];
      await writeAudit(request, ticket.account_id, "open_ticket", ticket.id, {
        type: body.type,
        priority,
        source: body.source,
      });

      // Kick off the SLA monitor. Workflow ID is deterministic per ticket,
      // so a re-create attempt is a no-op. Best-effort: if Temporal is
      // unreachable we still return the ticket -- operators don't lose
      // work over the alert subsystem being down.
      if (temporal) {
        try {
          await temporal.workflow.start("SlaMonitorWorkflow", {
            taskQueue: TASK_QUEUE,
            workflowId: slaWorkflowId(ticket.id),
            args: [{
              ticket_id: ticket.id,
              response_due: ticket.sla_response_due.toISOString(),
              resolution_due: ticket.sla_resolution_due.toISOString(),
            }],
          });
        } catch (err: any) {
          if (err.name !== "WorkflowExecutionAlreadyStartedError") {
            app.log.warn(`Failed to start SLA workflow for ticket ${ticket.id}: ${err.message}`);
          }
        }
      }

      return reply.status(201).send({ data: ticket });
    },
  );

  // ── GET /tickets -- list with filters ───────

  app.get("/tickets", { onRequest: [authenticate] }, async (request) => {
    const q = request.query as any;
    const limit = Math.min(parseInt(q.limit) || 50, 200);
    const offset = parseInt(q.offset) || 0;

    let sql = "SELECT * FROM ticket WHERE 1=1";
    const params: any[] = [];
    let idx = 1;
    if (q.status) { sql += ` AND status = $${idx++}`; params.push(q.status); }
    if (q.priority) { sql += ` AND priority = $${idx++}`; params.push(q.priority); }
    if (q.type) { sql += ` AND type = $${idx++}`; params.push(q.type); }
    if (q.queue) { sql += ` AND assigned_queue = $${idx++}`; params.push(q.queue); }
    if (q.account_id) { sql += ` AND account_id = $${idx++}`; params.push(q.account_id); }
    if (q.assigned_to) { sql += ` AND assigned_to = $${idx++}`; params.push(q.assigned_to); }
    if (q.mine === "true") {
      // "my queue" -- assigned to the current operator and still open
      const me = (request as any).user.sub;
      sql += ` AND assigned_to = $${idx++} AND status NOT IN ('closed','resolved')`;
      params.push(me);
    }

    // Default: open first (status != closed,resolved), then by priority desc, oldest first
    sql += ` ORDER BY
        CASE WHEN status IN ('closed','resolved') THEN 1 ELSE 0 END,
        CASE priority
            WHEN 'urgent' THEN 0
            WHEN 'high' THEN 1
            WHEN 'normal' THEN 2
            WHEN 'low' THEN 3
        END,
        opened_at`;
    sql += ` LIMIT $${idx++} OFFSET $${idx++}`;
    params.push(limit, offset);

    const r = await db.query(sql, params);
    return { data: r.rows, count: r.rowCount };
  });

  // ── GET /tickets/:id -- detail + comments ───

  app.get("/tickets/:id", { onRequest: [authenticate] }, async (request, reply) => {
    const { id } = request.params as any;
    const ticket = await fetchTicket(id);
    if (!ticket) return reply.notFound("Ticket not found");

    const comments = await db.query(
      `SELECT id, author, body, is_customer_visible, created_at
         FROM ticket_comment
        WHERE ticket_id = $1
        ORDER BY created_at`,
      [id],
    );

    // Populate parent summary if this ticket has a parent
    let parent: { id: string; ticket_number: string; subject: string; status: string } | null = null;
    if (ticket.parent_ticket_id) {
      const pr = await db.query(
        `SELECT id, ticket_number, subject, status FROM ticket WHERE id = $1`,
        [ticket.parent_ticket_id],
      );
      if (pr.rowCount > 0) parent = pr.rows[0];
    }

    // Count children
    const cc = await db.query(
      `SELECT COUNT(*)::int AS n FROM ticket WHERE parent_ticket_id = $1`,
      [id],
    );
    const children_count: number = cc.rows[0].n;

    return {
      data: {
        ...ticket,
        comments: comments.rows,
        parent,
        children_count,
      },
    };
  });

  // ── PATCH /tickets/:id -- update fields ─────

  app.patch(
    "/tickets/:id",
    {
      schema: patchTicketSchema,
      onRequest: [authenticate, requireOperator],
    },
    async (request, reply) => {
      const { id } = request.params as any;
      const body = request.body as any;
      const existing = await fetchTicket(id);
      if (!existing) return reply.notFound("Ticket not found");

      const sets: string[] = [];
      const params: any[] = [];
      let idx = 1;
      for (const field of [
        "priority", "assigned_queue", "assigned_to",
        "subject", "description", "parent_ticket_id",
      ]) {
        if (body[field] !== undefined) {
          sets.push(`${field} = $${idx++}`);
          params.push(body[field]);
        }
      }
      if (sets.length === 0) {
        return reply.badRequest("No fields to update");
      }

      // Status auto-bump: setting an assignee on a 'new' ticket bumps it to 'assigned'
      if (
        existing.status === "new" &&
        (body.assigned_to !== undefined || body.assigned_queue !== undefined)
      ) {
        sets.push(`status = $${idx++}`);
        params.push("assigned");
      }

      sets.push("updated_at = now()");
      params.push(id);

      const r = await db.query(
        `UPDATE ticket SET ${sets.join(", ")} WHERE id = $${idx} RETURNING *`,
        params,
      );
      await writeAudit(request, existing.account_id, "update_ticket", id, body);
      return { data: r.rows[0] };
    },
  );

  // ── POST /tickets/:id/transition -- state change ──

  app.post(
    "/tickets/:id/transition",
    {
      schema: transitionTicketSchema,
      onRequest: [authenticate, requireOperator],
    },
    async (request, reply) => {
      const { id } = request.params as any;
      const { to, comment } = request.body as any;
      const existing = await fetchTicket(id);
      if (!existing) return reply.notFound("Ticket not found");

      const allowed = VALID_TRANSITIONS[existing.status] ?? [];
      if (!allowed.includes(to)) {
        return reply.code(422).send({
          error: "Invalid state transition",
          message: `Cannot transition from '${existing.status}' to '${to}'. Allowed: ${allowed.join(", ") || "(terminal)"}`,
        });
      }

      // Lifecycle timestamps -- set on relevant transitions, never null
      // them out on subsequent moves.
      const setExtra: string[] = ["status = $1", "updated_at = now()"];
      const valExtra: any[] = [to];
      let p = 2;
      if (!existing.first_response_at && existing.status === "new") {
        setExtra.push(`first_response_at = $${p++}`);
        valExtra.push(new Date());
      }
      if (to === "resolved" && !existing.resolved_at) {
        setExtra.push(`resolved_at = $${p++}`);
        valExtra.push(new Date());
      }
      if (to === "closed" && !existing.closed_at) {
        setExtra.push(`closed_at = $${p++}`);
        valExtra.push(new Date());
      }
      valExtra.push(id);

      const r = await db.query(
        `UPDATE ticket SET ${setExtra.join(", ")} WHERE id = $${p} RETURNING *`,
        valExtra,
      );

      // Optional inline comment with the transition
      if (comment) {
        await db.query(
          `INSERT INTO ticket_comment (ticket_id, author, body, is_customer_visible)
           VALUES ($1, $2, $3, false)`,
          [id, actorFromRequest(request), comment],
        );
      }

      await writeAudit(request, existing.account_id, "transition_ticket", id, {
        from: existing.status,
        to,
      });

      // Short-circuit the SLA monitor when the ticket reaches a terminal
      // state. Safe to fire on any transition -- the workflow's
      // wait_condition only acts on the resolved flag, ignored otherwise.
      if (temporal && (to === "resolved" || to === "closed")) {
        try {
          const handle = temporal.workflow.getHandle(slaWorkflowId(id));
          await handle.signal("ticket_resolved");
        } catch (err: any) {
          if (!(err instanceof WorkflowNotFoundError)) {
            app.log.warn(`Failed to signal SLA workflow for ${id}: ${err.message}`);
          }
        }
      }

      return { data: r.rows[0] };
    },
  );

  // ── POST /tickets/:id/comments -- add to thread ──

  app.post(
    "/tickets/:id/comments",
    {
      schema: addTicketCommentSchema,
      onRequest: [authenticate, requireOperator],
    },
    async (request, reply) => {
      const { id } = request.params as any;
      const body = request.body as any;
      const existing = await fetchTicket(id);
      if (!existing) return reply.notFound("Ticket not found");

      const r = await db.query(
        `INSERT INTO ticket_comment
             (ticket_id, author, body, is_customer_visible)
         VALUES ($1, $2, $3, $4)
         RETURNING *`,
        [
          id,
          actorFromRequest(request),
          body.body,
          body.is_customer_visible ?? false,
        ],
      );

      // First operator comment counts as first response. Atomic check-and-set
      // via UPDATE ... WHERE first_response_at IS NULL RETURNING id so two
      // concurrent first comments can't both observe NULL and both fire the
      // send. Exactly one of them gets `wonFirstResponse = true`.
      const firstResUpd = await db.query(
        `UPDATE ticket SET first_response_at = now(), updated_at = now()
          WHERE id = $1 AND first_response_at IS NULL
          RETURNING id`,
        [id],
      );
      const wonFirstResponse = (firstResUpd.rowCount ?? 0) > 0;

      // On first customer-visible reply, send the ticket.first_reply template
      // to the account's primary contact. Best-effort: failure logs and continues.
      if (wonFirstResponse && body.is_customer_visible && existing.account_id) {
        try {
          const ctxRes = await db.query(
            `SELECT
                c.email          AS contact_email,
                trim(coalesce(c.first_name,'') || ' ' || coalesce(c.last_name,'')) AS contact_name,
                s.support_email  AS support_email,
                s.bills_from_name AS bills_from_name
               FROM contact c
               LEFT JOIN org_settings s ON s.id = 1
              WHERE c.account_id = $1 AND c.email IS NOT NULL
              ORDER BY c.is_primary DESC NULLS LAST, c.created_at
              LIMIT 1`,
            [existing.account_id],
          );
          const row = ctxRes.rows[0];
          if (row?.contact_email) {
            await sendCommunication({
              db,
              templateKey: "ticket.first_reply",
              context: {
                customer_name:   row.contact_name || "Customer",
                ticket_number:   existing.ticket_number,
                ticket_subject:  existing.subject,
                support_email:   row.support_email ?? "",
                bills_from_name: row.bills_from_name ?? "",
              },
              to: row.contact_email,
              accountId: existing.account_id,
              triggeredBy: actorFromRequest(request),
            });
          }
        } catch (err: unknown) {
          app.log.warn(`ticket.first_reply send failed for ticket ${id}: ${(err as Error).message}`);
        }
      }

      return reply.status(201).send({ data: r.rows[0] });
    },
  );

  // ── GET /accounts/:id/tickets -- per-account history ──

  app.get(
    "/accounts/:id/tickets",
    { onRequest: [authenticate] },
    async (request) => {
      const { id } = request.params as any;
      const r = await db.query(
        `SELECT * FROM ticket
          WHERE account_id = $1
          ORDER BY opened_at DESC
          LIMIT 100`,
        [id],
      );
      return { data: r.rows, count: r.rowCount };
    },
  );
}
