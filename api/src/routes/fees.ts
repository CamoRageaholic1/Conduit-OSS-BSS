import { FastifyInstance } from "fastify";

import { actorFromRequest, requireOperator } from "../auth-guards.js";
import { createFeeSchema, patchFeeSchema } from "../schemas.js";

export async function feeRoutes(app: FastifyInstance) {
  const db = (app as any).db;
  const authenticate = (app as any).authenticate;

  app.get("/fees", { onRequest: [authenticate] }, async () => {
    const r = await db.query("SELECT * FROM fee ORDER BY name ASC");
    return { data: r.rows, count: r.rowCount };
  });

  app.post(
    "/fees",
    { schema: createFeeSchema, onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { name, description, fee_type, amount_cents, is_taxable, is_active } =
        request.body as any;
      const r = await db.query(
        `INSERT INTO fee (name, description, fee_type, amount_cents, is_taxable, is_active)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [name, description ?? null, fee_type, amount_cents, is_taxable ?? true, is_active ?? true],
      );
      await db.query(
        `INSERT INTO activity (account_id, actor, action, entity_type, entity_id, details)
         VALUES (NULL, $1, 'create_fee', 'fee', $2, $3)`,
        [actorFromRequest(request), r.rows[0].id, JSON.stringify({ name, fee_type })],
      );
      return reply.status(201).send({ data: r.rows[0] });
    },
  );

  app.get("/fees/:id", { onRequest: [authenticate] }, async (request, reply) => {
    const { id } = request.params as any;
    const r = await db.query("SELECT * FROM fee WHERE id = $1", [id]);
    if (r.rowCount === 0) return reply.notFound("Fee not found");
    return { data: r.rows[0] };
  });

  app.patch(
    "/fees/:id",
    { schema: patchFeeSchema, onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { id } = request.params as any;
      const body = request.body as any;
      const sets: string[] = [];
      const params: any[] = [];
      let idx = 1;
      for (const field of ["name", "description", "fee_type", "amount_cents", "is_taxable", "is_active"]) {
        if (body[field] !== undefined) {
          sets.push(`${field} = $${idx++}`);
          params.push(body[field]);
        }
      }
      if (sets.length === 0) return reply.badRequest("No fields to update");
      params.push(id);
      const r = await db.query(
        `UPDATE fee SET ${sets.join(", ")} WHERE id = $${idx} RETURNING *`,
        params,
      );
      if (r.rowCount === 0) return reply.notFound("Fee not found");
      return { data: r.rows[0] };
    },
  );

  app.delete(
    "/fees/:id",
    { onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { id } = request.params as any;
      const refs = await db.query(
        "SELECT id FROM invoice_line WHERE fee_id = $1 LIMIT 1",
        [id],
      );
      if (refs.rowCount > 0) {
        return reply.code(409).send({
          error: "Conflict",
          message: "Fee is referenced by invoice lines; deactivate instead",
        });
      }
      const r = await db.query("DELETE FROM fee WHERE id = $1 RETURNING id", [id]);
      if (r.rowCount === 0) return reply.notFound("Fee not found");
      return { data: { id } };
    },
  );
}
