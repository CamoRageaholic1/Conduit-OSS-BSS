/**
 * Technician roster management.
 *
 *   GET    /technicians                 list, optional ?status=active&skill=fiber_splice
 *   POST   /technicians                 create
 *   GET    /technicians/:id             detail + current-week assignments
 *   PATCH  /technicians/:id             update name/email/phone/status/skills/notes
 *   GET    /technicians/:id/assignments list assignments, optional ?from=&to=
 *
 * All routes require authentication. Mutations also require operator role.
 */

import { FastifyInstance } from "fastify";

import {
  createTechnicianSchema,
  patchTechnicianSchema,
} from "../schemas.js";
import { actorFromRequest, requireOperator } from "../auth-guards.js";

export async function technicianRoutes(app: FastifyInstance) {
  const db = (app as any).db;
  const authenticate = (app as any).authenticate;

  async function fetchTechnician(id: string) {
    const r = await db.query("SELECT * FROM technician WHERE id = $1", [id]);
    return r.rowCount === 0 ? null : r.rows[0];
  }

  // ── GET /technicians ─────────────────────────────────────────────────

  app.get(
    "/technicians",
    { onRequest: [authenticate] },
    async (request) => {
      const q = request.query as any;
      let sql = "SELECT * FROM technician WHERE 1=1";
      const params: any[] = [];
      let idx = 1;
      if (q.status) { sql += ` AND status = $${idx++}`; params.push(q.status); }
      if (q.skill) { sql += ` AND $${idx++} = ANY(skills)`; params.push(q.skill); }
      sql += " ORDER BY last_name, first_name";
      const r = await db.query(sql, params);
      return { data: r.rows, count: r.rowCount };
    },
  );

  // ── POST /technicians ────────────────────────────────────────────────

  app.post(
    "/technicians",
    { schema: createTechnicianSchema, onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const body = request.body as any;
      const r = await db.query(
        `INSERT INTO technician
             (employee_number, first_name, last_name, email, phone,
              status, skills, home_service_location_id, notes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING *`,
        [
          body.employee_number,
          body.first_name,
          body.last_name,
          body.email ?? null,
          body.phone ?? null,
          body.status ?? "active",
          body.skills ?? [],
          body.home_service_location_id ?? null,
          body.notes ?? null,
        ],
      );
      return reply.status(201).send({ data: r.rows[0] });
    },
  );

  // ── GET /technicians/:id ─────────────────────────────────────────────

  app.get(
    "/technicians/:id",
    { onRequest: [authenticate] },
    async (request, reply) => {
      const { id } = request.params as any;
      const tech = await fetchTechnician(id);
      if (!tech) return reply.notFound("Technician not found");

      // Include current week's assignments
      const now = new Date();
      const weekStart = new Date(now);
      weekStart.setUTCHours(0, 0, 0, 0);
      weekStart.setUTCDate(weekStart.getUTCDate() - weekStart.getUTCDay());
      const weekEnd = new Date(weekStart);
      weekEnd.setUTCDate(weekEnd.getUTCDate() + 7);

      const assignments = await db.query(
        `SELECT da.*, t.subject AS ticket_subject, t.priority AS ticket_priority
           FROM dispatch_assignment da
           JOIN ticket t ON t.id = da.ticket_id
          WHERE da.technician_id = $1
            AND da.scheduled_start >= $2
            AND da.scheduled_start <  $3
          ORDER BY da.scheduled_start`,
        [id, weekStart, weekEnd],
      );

      return { data: { ...tech, assignments: assignments.rows } };
    },
  );

  // ── PATCH /technicians/:id ───────────────────────────────────────────

  app.patch(
    "/technicians/:id",
    { schema: patchTechnicianSchema, onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { id } = request.params as any;
      const body = request.body as any;
      const existing = await fetchTechnician(id);
      if (!existing) return reply.notFound("Technician not found");

      const sets: string[] = [];
      const params: any[] = [];
      let idx = 1;
      for (const field of ["first_name", "last_name", "email", "phone", "status", "skills", "notes"]) {
        if (body[field] !== undefined) {
          sets.push(`${field} = $${idx++}`);
          params.push(body[field]);
        }
      }
      if (sets.length === 0) return reply.badRequest("No fields to update");

      sets.push("updated_at = now()");
      params.push(id);

      const r = await db.query(
        `UPDATE technician SET ${sets.join(", ")} WHERE id = $${idx} RETURNING *`,
        params,
      );
      return { data: r.rows[0] };
    },
  );

  // ── GET /technicians/:id/assignments ─────────────────────────────────

  app.get(
    "/technicians/:id/assignments",
    { onRequest: [authenticate] },
    async (request, reply) => {
      const { id } = request.params as any;
      const q = request.query as any;
      const tech = await fetchTechnician(id);
      if (!tech) return reply.notFound("Technician not found");

      let sql = `
        SELECT da.*, t.subject AS ticket_subject, t.priority AS ticket_priority
          FROM dispatch_assignment da
          JOIN ticket t ON t.id = da.ticket_id
         WHERE da.technician_id = $1`;
      const params: any[] = [id];
      let idx = 2;
      if (q.from) { sql += ` AND da.scheduled_start >= $${idx++}`; params.push(q.from); }
      if (q.to) { sql += ` AND da.scheduled_start <  $${idx++}`; params.push(q.to); }
      sql += " ORDER BY da.scheduled_start";

      const r = await db.query(sql, params);
      return { data: r.rows, count: r.rowCount };
    },
  );

  // Suppress unused-variable warning -- actor used in future mutation audit
  void actorFromRequest;
}
