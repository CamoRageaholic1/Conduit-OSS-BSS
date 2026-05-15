import { FastifyInstance } from "fastify";

import { actorFromRequest, requireOperator } from "../auth-guards.js";
import { createDiscountSchema, patchDiscountSchema } from "../schemas.js";

export async function discountRoutes(app: FastifyInstance) {
  const db = (app as any).db;
  const authenticate = (app as any).authenticate;

  app.get("/discounts", { onRequest: [authenticate] }, async () => {
    const r = await db.query(
      "SELECT * FROM discount ORDER BY name ASC",
    );
    return { data: r.rows, count: r.rowCount };
  });

  app.post(
    "/discounts",
    { schema: createDiscountSchema, onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { name, description, discount_type, value, max_months, is_active } =
        request.body as any;
      try {
        const r = await db.query(
          `INSERT INTO discount (name, description, discount_type, value, max_months, is_active)
           VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
          [name, description ?? null, discount_type, value, max_months ?? null, is_active ?? true],
        );
        await db.query(
          `INSERT INTO activity (account_id, actor, action, entity_type, entity_id, details)
           VALUES (NULL, $1, 'create_discount', 'discount', $2, $3)`,
          [actorFromRequest(request), r.rows[0].id, JSON.stringify({ name, discount_type })],
        );
        return reply.status(201).send({ data: r.rows[0] });
      } catch (err: any) {
        if (err.code === "23505") {
          return reply.code(409).send({ error: "Conflict", message: "Discount name already exists" });
        }
        throw err;
      }
    },
  );

  app.get("/discounts/:id", { onRequest: [authenticate] }, async (request, reply) => {
    const { id } = request.params as any;
    const r = await db.query("SELECT * FROM discount WHERE id = $1", [id]);
    if (r.rowCount === 0) return reply.notFound("Discount not found");
    return { data: r.rows[0] };
  });

  app.patch(
    "/discounts/:id",
    { schema: patchDiscountSchema, onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { id } = request.params as any;
      const body = request.body as any;
      const sets: string[] = [];
      const params: any[] = [];
      let idx = 1;
      for (const field of ["name", "description", "discount_type", "value", "max_months", "is_active"]) {
        if (body[field] !== undefined) {
          sets.push(`${field} = $${idx++}`);
          params.push(body[field]);
        }
      }
      if (sets.length === 0) return reply.badRequest("No fields to update");
      params.push(id);
      const r = await db.query(
        `UPDATE discount SET ${sets.join(", ")} WHERE id = $${idx} RETURNING *`,
        params,
      );
      if (r.rowCount === 0) return reply.notFound("Discount not found");
      return { data: r.rows[0] };
    },
  );

  app.delete(
    "/discounts/:id",
    { onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { id } = request.params as any;
      const subs = await db.query(
        "SELECT id FROM subscription WHERE discount_id = $1 LIMIT 1",
        [id],
      );
      if (subs.rowCount > 0) {
        return reply.code(409).send({
          error: "Conflict",
          message: "Discount is referenced by subscriptions; deactivate instead",
        });
      }
      const r = await db.query("DELETE FROM discount WHERE id = $1 RETURNING id", [id]);
      if (r.rowCount === 0) return reply.notFound("Discount not found");
      return { data: { id } };
    },
  );
}
