/**
 * Communications routes.
 *
 *   GET    /communication-templates           list (operator+)
 *   POST   /communication-templates           create (admin)
 *   GET    /communication-templates/:id       detail (operator+)
 *   PATCH  /communication-templates/:id       update (admin)
 *   DELETE /communication-templates/:id       soft-delete or hard (admin)
 *
 *   GET    /communications                    send history (operator+)
 *   GET    /communications/:id                single send (operator+)
 *   POST   /communications/preview            render without send (operator+)
 *   POST   /communications/send               render + send now (operator+)
 */

import { FastifyInstance } from "fastify";
import {
  communicationPreviewSchema,
  communicationSendListQuerySchema,
  communicationSendSchema,
  communicationTemplateListQuerySchema,
  createCommunicationTemplateSchema,
  patchCommunicationTemplateSchema,
} from "../schemas.js";
import { requireAdmin, requireOperator } from "../auth-guards.js";
import { actorFromRequest } from "../auth-guards.js";
import { renderTemplate, sendCommunication } from "../services/comms.js";

export async function communicationRoutes(app: FastifyInstance) {
  const db = (app as any).db;
  const authenticate = (app as any).authenticate;

  // ── Templates ───────────────────────────────────────────────────────

  app.get(
    "/communication-templates",
    {
      schema: communicationTemplateListQuerySchema,
      onRequest: [authenticate, requireOperator],
    },
    async (request) => {
      const q = request.query as any;
      let sql = "SELECT * FROM communication_template WHERE 1=1";
      const params: unknown[] = [];
      let idx = 1;
      if (q.channel) { sql += ` AND channel = $${idx++}`; params.push(q.channel); }
      if (q.active !== undefined) { sql += ` AND is_active = $${idx++}`; params.push(q.active === "true"); }
      sql += " ORDER BY key";
      const r = await db.query(sql, params);
      return { data: r.rows, count: r.rowCount };
    },
  );

  app.post(
    "/communication-templates",
    {
      schema: createCommunicationTemplateSchema,
      onRequest: [authenticate, requireAdmin],
    },
    async (request, reply) => {
      const body = request.body as any;
      const r = await db.query(
        `INSERT INTO communication_template
           (key, channel, subject, body, from_name, from_email, is_active, description)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING *`,
        [
          body.key,
          body.channel,
          body.subject ?? null,
          body.body,
          body.from_name ?? null,
          body.from_email ?? null,
          body.is_active ?? true,
          body.description ?? null,
        ],
      );
      return reply.status(201).send({ data: r.rows[0] });
    },
  );

  app.get(
    "/communication-templates/:id",
    { onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { id } = request.params as any;
      const r = await db.query(
        "SELECT * FROM communication_template WHERE id = $1",
        [id],
      );
      if (r.rowCount === 0) return reply.notFound("Template not found");
      return { data: r.rows[0] };
    },
  );

  app.patch(
    "/communication-templates/:id",
    {
      schema: patchCommunicationTemplateSchema,
      onRequest: [authenticate, requireAdmin],
    },
    async (request, reply) => {
      const { id } = request.params as any;
      const body = request.body as any;
      const sets: string[] = [];
      const params: unknown[] = [];
      let idx = 1;
      for (const field of ["subject", "body", "from_name", "from_email", "is_active", "description"]) {
        if (body[field] !== undefined) {
          sets.push(`${field} = $${idx++}`);
          params.push(body[field]);
        }
      }
      if (sets.length === 0) return reply.badRequest("No fields to update");
      sets.push("updated_at = now()");
      params.push(id);
      const r = await db.query(
        `UPDATE communication_template SET ${sets.join(", ")} WHERE id = $${idx} RETURNING *`,
        params,
      );
      if (r.rowCount === 0) return reply.notFound("Template not found");
      return { data: r.rows[0] };
    },
  );

  app.delete(
    "/communication-templates/:id",
    { onRequest: [authenticate, requireAdmin] },
    async (request, reply) => {
      const { id } = request.params as any;
      const q = request.query as any;
      if (q.hard === "true") {
        const r = await db.query(
          "DELETE FROM communication_template WHERE id = $1 RETURNING id",
          [id],
        );
        if (r.rowCount === 0) return reply.notFound("Template not found");
        return reply.status(204).send();
      }
      // Soft delete
      const r = await db.query(
        "UPDATE communication_template SET is_active = false, updated_at = now() WHERE id = $1 RETURNING *",
        [id],
      );
      if (r.rowCount === 0) return reply.notFound("Template not found");
      return { data: r.rows[0] };
    },
  );

  // ── Send history ────────────────────────────────────────────────────

  app.get(
    "/communications",
    {
      schema: communicationSendListQuerySchema,
      onRequest: [authenticate, requireOperator],
    },
    async (request) => {
      const q = request.query as any;
      const limit = Math.min(parseInt(q.limit) || 50, 200);
      const offset = parseInt(q.offset) || 0;
      let sql = `
        SELECT cs.*, ct.key AS template_key
          FROM communication_send cs
          LEFT JOIN communication_template ct ON ct.id = cs.template_id
         WHERE 1=1`;
      const params: unknown[] = [];
      let idx = 1;
      if (q.account_id)   { sql += ` AND cs.account_id = $${idx++}`;     params.push(q.account_id); }
      if (q.template_key) { sql += ` AND ct.key = $${idx++}`;            params.push(q.template_key); }
      if (q.channel)      { sql += ` AND cs.channel = $${idx++}`;        params.push(q.channel); }
      if (q.status)       { sql += ` AND cs.status = $${idx++}`;         params.push(q.status); }
      if (q.from)         { sql += ` AND cs.triggered_at >= $${idx++}`;  params.push(q.from); }
      if (q.to)           { sql += ` AND cs.triggered_at <= $${idx++}`;  params.push(q.to); }
      sql += ` ORDER BY cs.triggered_at DESC LIMIT $${idx++} OFFSET $${idx++}`;
      params.push(limit, offset);
      const r = await db.query(sql, params);
      return { data: r.rows, count: r.rowCount };
    },
  );

  app.get(
    "/communications/:id",
    { onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { id } = request.params as any;
      const r = await db.query(
        `SELECT cs.*, ct.key AS template_key
           FROM communication_send cs
           LEFT JOIN communication_template ct ON ct.id = cs.template_id
          WHERE cs.id = $1`,
        [id],
      );
      if (r.rowCount === 0) return reply.notFound("Send record not found");
      return { data: r.rows[0] };
    },
  );

  // ── Preview (render without sending) ───────────────────────────────

  app.post(
    "/communications/preview",
    {
      schema: communicationPreviewSchema,
      onRequest: [authenticate, requireOperator],
    },
    async (request, reply) => {
      const body = request.body as any;
      const tmplRes = await db.query(
        "SELECT * FROM communication_template WHERE key = $1 AND is_active = true",
        [body.template_key],
      );
      if (tmplRes.rowCount === 0) return reply.notFound(`Template '${body.template_key}' not found`);
      const rendered = renderTemplate(tmplRes.rows[0], body.context ?? {});
      return { data: rendered };
    },
  );

  // ── Send now ────────────────────────────────────────────────────────

  app.post(
    "/communications/send",
    {
      schema: communicationSendSchema,
      onRequest: [authenticate, requireOperator],
    },
    async (request, reply) => {
      const body = request.body as any;
      const actor = actorFromRequest(request);
      try {
        const row = await sendCommunication({
          db,
          templateKey: body.template_key,
          context: body.context ?? {},
          to: body.to,
          accountId: body.account_id,
          triggeredBy: actor,
        });
        return reply.status(201).send({ data: row });
      } catch (err: unknown) {
        const e = err as any;
        if (e.statusCode === 404) return reply.notFound(e.message);
        throw err;
      }
    },
  );
}
