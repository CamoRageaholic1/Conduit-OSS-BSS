/**
 * Schedule management for individual technicians.
 *
 *   GET    /technicians/:id/schedule       weekly pattern + exceptions
 *   PUT    /technicians/:id/schedule       replace weekly pattern
 *   POST   /technicians/:id/exceptions     create exception
 *   PATCH  /exceptions/:exId              update exception
 *   DELETE /exceptions/:exId              delete exception
 */

import { FastifyInstance } from "fastify";

import {
  createScheduleExceptionSchema,
  patchScheduleExceptionSchema,
  putWeeklyPatternSchema,
} from "../schemas.js";
import { actorFromRequest, requireOperator } from "../auth-guards.js";

export async function technicianScheduleRoutes(app: FastifyInstance) {
  const db = (app as any).db;
  const authenticate = (app as any).authenticate;

  // ── GET /technicians/:id/schedule ────────────────────────────────────

  app.get(
    "/technicians/:id/schedule",
    { onRequest: [authenticate] },
    async (request, reply) => {
      const { id } = request.params as any;
      const techRes = await db.query("SELECT id FROM technician WHERE id = $1", [id]);
      if (techRes.rowCount === 0) return reply.notFound("Technician not found");

      const pattern = await db.query(
        `SELECT * FROM technician_schedule
          WHERE technician_id = $1
          ORDER BY weekday, start_time`,
        [id],
      );
      const exceptions = await db.query(
        `SELECT * FROM technician_schedule_exception
          WHERE technician_id = $1
          ORDER BY starts_at`,
        [id],
      );
      return { data: { weekly_pattern: pattern.rows, exceptions: exceptions.rows } };
    },
  );

  // ── PUT /technicians/:id/schedule ────────────────────────────────────

  app.put(
    "/technicians/:id/schedule",
    { schema: putWeeklyPatternSchema, onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { id } = request.params as any;
      const { weekly_pattern } = request.body as any;

      const techRes = await db.query("SELECT id FROM technician WHERE id = $1", [id]);
      if (techRes.rowCount === 0) return reply.notFound("Technician not found");

      for (const row of weekly_pattern) {
        const [sh, sm] = (row.start_time as string).split(":").map(Number);
        const [eh, em] = (row.end_time as string).split(":").map(Number);
        if (eh * 60 + em <= sh * 60 + sm) {
          return reply.badRequest(`end_time must be after start_time for weekday ${row.weekday}`);
        }
      }

      await db.query("BEGIN");
      try {
        await db.query(
          `DELETE FROM technician_schedule
            WHERE technician_id = $1 AND effective_until IS NULL`,
          [id],
        );
        for (const row of weekly_pattern) {
          await db.query(
            `INSERT INTO technician_schedule
                 (technician_id, weekday, start_time, end_time, effective_from, effective_until)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [
              id,
              row.weekday,
              row.start_time,
              row.end_time,
              row.effective_from ?? new Date().toISOString().slice(0, 10),
              row.effective_until ?? null,
            ],
          );
        }
        await db.query("COMMIT");
      } catch (err) {
        await db.query("ROLLBACK");
        throw err;
      }

      const updated = await db.query(
        `SELECT * FROM technician_schedule
          WHERE technician_id = $1 AND effective_until IS NULL
          ORDER BY weekday, start_time`,
        [id],
      );
      return { data: { weekly_pattern: updated.rows } };
    },
  );

  // ── POST /technicians/:id/exceptions ────────────────────────────────

  app.post(
    "/technicians/:id/exceptions",
    { schema: createScheduleExceptionSchema, onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { id } = request.params as any;
      const body = request.body as any;

      const techRes = await db.query("SELECT id FROM technician WHERE id = $1", [id]);
      if (techRes.rowCount === 0) return reply.notFound("Technician not found");

      if (new Date(body.ends_at) <= new Date(body.starts_at)) {
        return reply.badRequest("ends_at must be after starts_at");
      }

      const actor = actorFromRequest(request);
      const r = await db.query(
        `INSERT INTO technician_schedule_exception
             (technician_id, kind, starts_at, ends_at, notes, created_by)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [id, body.kind, body.starts_at, body.ends_at, body.notes ?? null, actor],
      );
      return reply.status(201).send({ data: r.rows[0] });
    },
  );

  // ── PATCH /exceptions/:exId ──────────────────────────────────────────

  app.patch(
    "/exceptions/:exId",
    { schema: patchScheduleExceptionSchema, onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { exId } = request.params as any;
      const body = request.body as any;

      const existing = await db.query(
        "SELECT * FROM technician_schedule_exception WHERE id = $1",
        [exId],
      );
      if (existing.rowCount === 0) return reply.notFound("Exception not found");

      const starts = body.starts_at ? new Date(body.starts_at) : existing.rows[0].starts_at;
      const ends = body.ends_at ? new Date(body.ends_at) : existing.rows[0].ends_at;
      if (ends <= starts) return reply.badRequest("ends_at must be after starts_at");

      const sets: string[] = [];
      const params: any[] = [];
      let idx = 1;
      for (const field of ["kind", "starts_at", "ends_at", "notes"]) {
        if (body[field] !== undefined) {
          sets.push(`${field} = $${idx++}`);
          params.push(body[field]);
        }
      }
      if (sets.length === 0) return reply.badRequest("No fields to update");

      sets.push("updated_at = now()");
      params.push(exId);

      const r = await db.query(
        `UPDATE technician_schedule_exception SET ${sets.join(", ")} WHERE id = $${idx} RETURNING *`,
        params,
      );
      return { data: r.rows[0] };
    },
  );

  // ── DELETE /exceptions/:exId ─────────────────────────────────────────

  app.delete(
    "/exceptions/:exId",
    { onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { exId } = request.params as any;
      const r = await db.query(
        "DELETE FROM technician_schedule_exception WHERE id = $1 RETURNING id",
        [exId],
      );
      if (r.rowCount === 0) return reply.notFound("Exception not found");
      return reply.status(204).send();
    },
  );
}
