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
import {
  checkTechnicianAvailability,
  type WeeklyPatternRow,
  type ExceptionRow,
  type AssignmentRow,
} from "../services/technician-availability.js";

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

  async function loadAvailability(
    technicianId: string,
    windowStart: Date,
    windowEnd: Date,
    excludeAssignmentId?: string,
  ) {
    const patternRes = await db.query(
      "SELECT weekday, start_time, end_time, effective_from, effective_until FROM technician_schedule WHERE technician_id = $1",
      [technicianId],
    );
    const exceptRes = await db.query(
      `SELECT kind, starts_at, ends_at FROM technician_schedule_exception
        WHERE technician_id = $1 AND starts_at < $2 AND ends_at > $3`,
      [technicianId, windowEnd, windowStart],
    );
    let assignSql = `SELECT scheduled_start, scheduled_end, status FROM dispatch_assignment
      WHERE technician_id = $1 AND scheduled_start < $2 AND scheduled_end > $3`;
    const assignParams: any[] = [technicianId, windowEnd, windowStart];
    if (excludeAssignmentId) {
      assignSql += " AND id != $4";
      assignParams.push(excludeAssignmentId);
    }
    const assignRes = await db.query(assignSql, assignParams);

    const weeklyPattern: WeeklyPatternRow[] = patternRes.rows.map((r: any) => ({
      weekday: r.weekday,
      startTime: r.start_time.slice(0, 5),
      endTime: r.end_time.slice(0, 5),
      effectiveFrom: new Date(r.effective_from),
      effectiveUntil: r.effective_until ? new Date(r.effective_until) : null,
    }));
    const exceptions: ExceptionRow[] = exceptRes.rows.map((r: any) => ({
      kind: r.kind,
      startsAt: new Date(r.starts_at),
      endsAt: new Date(r.ends_at),
    }));
    const existingAssignments: AssignmentRow[] = assignRes.rows.map((r: any) => ({
      scheduledStart: new Date(r.scheduled_start),
      scheduledEnd: new Date(r.scheduled_end),
      status: r.status,
    }));

    return checkTechnicianAvailability({ windowStart, windowEnd, weeklyPattern, exceptions, existingAssignments });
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

  // ── GET /dispatch/available-technicians ─────────────────────────────

  app.get(
    "/dispatch/available-technicians",
    { onRequest: [authenticate] },
    async (request, reply) => {
      const q = request.query as any;
      if (!q.start || !q.end) return reply.badRequest("start and end query params required");

      const windowStart = new Date(q.start);
      const windowEnd = new Date(q.end);
      if (isNaN(windowStart.getTime()) || isNaN(windowEnd.getTime())) {
        return reply.badRequest("Invalid start or end date");
      }

      let techSql = `SELECT * FROM technician WHERE status = $1`;
      const techParams: any[] = [q.status ?? "active"];
      let tidx = 2;
      if (q.skill) { techSql += ` AND $${tidx++} = ANY(skills)`; techParams.push(q.skill); }
      techSql += " ORDER BY last_name, first_name";
      const techRes = await db.query(techSql, techParams);

      const results = await Promise.all(
        techRes.rows.map(async (tech: any) => {
          const avail = await loadAvailability(tech.id, windowStart, windowEnd);
          return {
            technician_id: tech.id,
            name: `${tech.first_name} ${tech.last_name}`,
            available: avail.available,
            reason: avail.available ? null : (avail as any).reason,
            skills: tech.skills,
          };
        }),
      );
      return { data: results };
    },
  );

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

      const avail = await loadAvailability(
        body.technician_id,
        new Date(body.scheduled_start),
        new Date(body.scheduled_end),
      );
      if (!avail.available) {
        const reason = (avail as any).reason as string;
        if (reason === "already booked") {
          return reply.code(409).send({
            error: "Schedule conflict",
            message: "Technician already has a conflicting assignment in that window",
          });
        }
        return reply.code(422).send({
          error: "Technician not available",
          message: reason,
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

      // Auto-bump ticket to 'assigned' when it was still 'new'. We do NOT
      // write tech.id into ticket.assigned_to -- that column FKs to
      // app_user (operator who claimed the ticket) and technicians are
      // a different entity. The dispatch_assignment row is the canonical
      // ticket↔tech link.
      if (ticket.status === "new") {
        await db.query(
          `UPDATE ticket SET status = 'assigned', updated_at = now() WHERE id = $1`,
          [ticketId],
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
        const avail = await loadAvailability(
          technicianId,
          new Date(start),
          new Date(end),
          id,
        );
        if (!avail.available) {
          const reason = (avail as any).reason as string;
          if (reason === "already booked") {
            return reply.code(409).send({
              error: "Schedule conflict",
              message: "Technician already has a conflicting assignment in that window",
            });
          }
          return reply.code(422).send({
            error: "Technician not available",
            message: reason,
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
