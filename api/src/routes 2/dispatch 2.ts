/**
 * Dispatch assignment routes.
 *
 *   GET    /dispatch                        board view (by date/tech/status)
 *   POST   /tickets/:id/dispatch            assign a tech to a ticket
 *   GET    /dispatch/:id                    detail
 *   PATCH  /dispatch/:id                    reschedule / reassign
 *   POST   /dispatch/:id/transition         state-machine transition
 *
 * State machine (server-enforced):
 *   scheduled  → en_route  | cancelled
 *   en_route   → on_site   | cancelled | no_show
 *   on_site    → completed | cancelled
 *   completed  → (terminal)
 *   cancelled  → (terminal)
 *   no_show    → scheduled  (rebook)
 *
 * Overlap rule: a technician may not have two non-terminal (non-cancelled,
 * non-no_show) assignments whose windows overlap. Returns 409 on conflict.
 *
 * On completed: appends a ticket_comment to the linked ticket.
 * Audit: every mutation writes an activity row scoped to ticket.account_id.
 */

import { FastifyInstance } from "fastify";

import {
  createDispatchSchema,
  patchDispatchSchema,
  transitionDispatchSchema,
} from "../schemas.js";
import { actorFromRequest, requireOperator } from "../auth-guards.js";

const DISPATCH_TRANSITIONS: Record<string, string[]> = {
  scheduled: ["en_route", "cancelled"],
  en_route: ["on_site", "cancelled", "no_show"],
  on_site: ["completed", "cancelled"],
  completed: [],
  cancelled: [],
  no_show: ["scheduled"],
};

export async function dispatchRoutes(app: FastifyInstance) {
  const db = (app as any).db;
  const authenticate = (app as any).authenticate;

  async function fetchAssignment(id: string) {
    const r = await db.query(
      `SELECT da.*, t.account_id AS ticket_account_id
         FROM dispatch_assignment da
         JOIN ticket t ON t.id = da.ticket_id
        WHERE da.id = $1`,
      [id],
    );
    return r.rowCount === 0 ? null : r.rows[0];
  }

  async function checkOverlap(
    technicianId: string,
    start: string,
    end: string,
    excludeId?: string,
  ): Promise<boolean> {
    let sql = `
      SELECT 1 FROM dispatch_assignment
       WHERE technician_id = $1
         AND status NOT IN ('cancelled', 'no_show')
         AND scheduled_start < $3
         AND scheduled_end   > $2`;
    const params: any[] = [technicianId, start, end];
    if (excludeId) {
      sql += ` AND id != $4`;
      params.push(excludeId);
    }
    const r = await db.query(sql, params);
    return (r.rowCount ?? 0) > 0;
  }

  async function writeAudit(
    request: any,
    accountId: string | null,
    action: string,
    ticketId: string,
    details: Record<string, unknown>,
  ) {
    if (!accountId) return;
    await db.query(
      `INSERT INTO activity
           (account_id, actor, action, entity_type, entity_id, details)
       VALUES ($1, $2, $3, 'dispatch_assignment', $4, $5)`,
      [accountId, actorFromRequest(request), action, ticketId, JSON.stringify(details)],
    );
  }

  // ── GET /dispatch -- board view ──────────────────────────────────────

  app.get(
    "/dispatch",
    { onRequest: [authenticate] },
    async (request) => {
      const q = request.query as any;
      const date = q.date ?? new Date().toISOString().slice(0, 10);
      const dayStart = new Date(`${date}T00:00:00Z`);
      const dayEnd = new Date(dayStart);
      dayEnd.setUTCDate(dayEnd.getUTCDate() + 1);

      let sql = `
        SELECT da.*,
               t.subject AS ticket_subject, t.priority AS ticket_priority,
               tech.first_name, tech.last_name
          FROM dispatch_assignment da
          JOIN ticket t ON t.id = da.ticket_id
          JOIN technician tech ON tech.id = da.technician_id
         WHERE da.scheduled_start >= $1
           AND da.scheduled_start <  $2`;
      const params: any[] = [dayStart, dayEnd];
      let idx = 3;

      if (q.technician_id) { sql += ` AND da.technician_id = $${idx++}`; params.push(q.technician_id); }
      if (q.status) { sql += ` AND da.status = $${idx++}`; params.push(q.status); }

      sql += " ORDER BY da.scheduled_start, tech.last_name";
      const r = await db.query(sql, params);
      return { data: r.rows, count: r.rowCount };
    },
  );

  // ── POST /tickets/:id/dispatch -- create assignment ──────────────────

  app.post(
    "/tickets/:id/dispatch",
    { schema: createDispatchSchema, onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { id: ticketId } = request.params as any;
      const body = request.body as any;

      const ticketRes = await db.query("SELECT * FROM ticket WHERE id = $1", [ticketId]);
      if (ticketRes.rowCount === 0) return reply.notFound("Ticket not found");
      const ticket = ticketRes.rows[0];

      const terminalStatuses = ["closed", "resolved"];
      if (terminalStatuses.includes(ticket.status)) {
        return reply.badRequest(`Cannot dispatch a ticket in '${ticket.status}' status`);
      }

      const techRes = await db.query("SELECT * FROM technician WHERE id = $1", [body.technician_id]);
      if (techRes.rowCount === 0) return reply.notFound("Technician not found");
      const tech = techRes.rows[0];

      const overlapping = await checkOverlap(
        body.technician_id,
        body.scheduled_start,
        body.scheduled_end,
      );
      if (overlapping) {
        return reply.code(409).send({
          error: "Schedule conflict",
          message: "Technician already has a conflicting assignment in that window",
        });
      }

      const actor = actorFromRequest(request);
      const r = await db.query(
        `INSERT INTO dispatch_assignment
             (ticket_id, technician_id, scheduled_start, scheduled_end, notes, assigned_by)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [
          ticketId,
          body.technician_id,
          body.scheduled_start,
          body.scheduled_end,
          body.notes ?? null,
          actor,
        ],
      );
      const assignment = r.rows[0];

      // Auto-bump ticket to 'assigned' and set assigned_to for back-compat
      if (ticket.status === "new") {
        await db.query(
          `UPDATE ticket SET status = 'assigned', assigned_to = $1, updated_at = now() WHERE id = $2`,
          [tech.id, ticketId],
        );
      } else {
        await db.query(
          `UPDATE ticket SET assigned_to = $1, updated_at = now() WHERE id = $2`,
          [tech.id, ticketId],
        );
      }

      await writeAudit(request, ticket.account_id, "create_dispatch", ticketId, {
        assignment_id: assignment.id,
        technician_id: body.technician_id,
        scheduled_start: body.scheduled_start,
        scheduled_end: body.scheduled_end,
      });

      return reply.status(201).send({ data: assignment });
    },
  );

  // ── GET /dispatch/:id ────────────────────────────────────────────────

  app.get(
    "/dispatch/:id",
    { onRequest: [authenticate] },
    async (request, reply) => {
      const { id } = request.params as any;
      const r = await db.query(
        `SELECT da.*,
                t.subject AS ticket_subject, t.priority AS ticket_priority,
                tech.first_name, tech.last_name, tech.employee_number
           FROM dispatch_assignment da
           JOIN ticket t    ON t.id    = da.ticket_id
           JOIN technician tech ON tech.id = da.technician_id
          WHERE da.id = $1`,
        [id],
      );
      if (r.rowCount === 0) return reply.notFound("Dispatch assignment not found");
      return { data: r.rows[0] };
    },
  );

  // ── PATCH /dispatch/:id -- reschedule / reassign ─────────────────────

  app.patch(
    "/dispatch/:id",
    { schema: patchDispatchSchema, onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { id } = request.params as any;
      const body = request.body as any;
      const existing = await fetchAssignment(id);
      if (!existing) return reply.notFound("Dispatch assignment not found");

      const technicianId = body.technician_id ?? existing.technician_id;
      const start = body.scheduled_start ?? existing.scheduled_start.toISOString();
      const end = body.scheduled_end ?? existing.scheduled_end.toISOString();

      if (body.technician_id || body.scheduled_start || body.scheduled_end) {
        const overlapping = await checkOverlap(technicianId, start, end, id);
        if (overlapping) {
          return reply.code(409).send({
            error: "Schedule conflict",
            message: "Technician already has a conflicting assignment in that window",
          });
        }
      }

      const sets: string[] = [];
      const params: any[] = [];
      let idx = 1;
      for (const field of ["technician_id", "scheduled_start", "scheduled_end", "notes"]) {
        if (body[field] !== undefined) {
          sets.push(`${field} = $${idx++}`);
          params.push(body[field]);
        }
      }
      if (sets.length === 0) return reply.badRequest("No fields to update");

      sets.push("updated_at = now()");
      params.push(id);

      const r = await db.query(
        `UPDATE dispatch_assignment SET ${sets.join(", ")} WHERE id = $${idx} RETURNING *`,
        params,
      );
      await writeAudit(request, existing.ticket_account_id, "patch_dispatch", existing.ticket_id, {
        assignment_id: id,
        changes: body,
      });

      return { data: r.rows[0] };
    },
  );

  // ── POST /dispatch/:id/transition ────────────────────────────────────

  app.post(
    "/dispatch/:id/transition",
    { schema: transitionDispatchSchema, onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { id } = request.params as any;
      const { to, note } = request.body as any;
      const existing = await fetchAssignment(id);
      if (!existing) return reply.notFound("Dispatch assignment not found");

      const allowed = DISPATCH_TRANSITIONS[existing.status] ?? [];
      if (!allowed.includes(to)) {
        return reply.code(422).send({
          error: "Invalid state transition",
          message: `Cannot transition dispatch from '${existing.status}' to '${to}'. Allowed: ${allowed.join(", ") || "(terminal)"}`,
        });
      }

      const sets: string[] = ["status = $1", "updated_at = now()"];
      const vals: any[] = [to];
      let p = 2;

      if (to === "en_route") {
        sets.push(`en_route_at = $${p++}`);
        vals.push(new Date());
      }
      if (to === "on_site") {
        sets.push(`arrived_at = $${p++}`);
        vals.push(new Date());
      }
      if (to === "completed") {
        sets.push(`completed_at = $${p++}`);
        vals.push(new Date());
      }
      // no_show rebook: clear timestamps so the rescheduled leg is fresh
      if (to === "scheduled" && existing.status === "no_show") {
        sets.push(`en_route_at = NULL, arrived_at = NULL, completed_at = NULL`);
      }

      vals.push(id);
      const r = await db.query(
        `UPDATE dispatch_assignment SET ${sets.join(", ")} WHERE id = $${p} RETURNING *`,
        vals,
      );
      const updated = r.rows[0];

      // On completed: append a ticket_comment
      if (to === "completed") {
        const actor = actorFromRequest(request);
        const commentBody = `Tech completed dispatch.${note ? " " + note : ""}`;
        await db.query(
          `INSERT INTO ticket_comment (ticket_id, author, body, is_customer_visible)
           VALUES ($1, $2, $3, false)`,
          [existing.ticket_id, actor, commentBody],
        );
      }

      await writeAudit(request, existing.ticket_account_id, "transition_dispatch", existing.ticket_id, {
        assignment_id: id,
        from: existing.status,
        to,
      });

      return { data: updated };
    },
  );
}
