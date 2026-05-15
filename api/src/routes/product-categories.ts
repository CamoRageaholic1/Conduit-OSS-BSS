import { FastifyInstance } from "fastify";

import { actorFromRequest, requireOperator } from "../auth-guards.js";
import {
  createProductCategorySchema,
  patchProductCategorySchema,
} from "../schemas.js";

export async function productCategoryRoutes(app: FastifyInstance) {
  const db = (app as any).db;
  const authenticate = (app as any).authenticate;

  app.get("/product-categories", { onRequest: [authenticate] }, async () => {
    const r = await db.query(
      "SELECT * FROM product_category ORDER BY sort_order ASC, name ASC",
    );
    return { data: r.rows, count: r.rowCount };
  });

  app.post(
    "/product-categories",
    { schema: createProductCategorySchema, onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { name, parent_id, sort_order } = request.body as any;
      const r = await db.query(
        `INSERT INTO product_category (name, parent_id, sort_order)
         VALUES ($1, $2, $3) RETURNING *`,
        [name, parent_id ?? null, sort_order ?? 0],
      );
      await db.query(
        `INSERT INTO activity (account_id, actor, action, entity_type, entity_id, details)
         VALUES (NULL, $1, 'create_product_category', 'product_category', $2, $3)`,
        [actorFromRequest(request), r.rows[0].id, JSON.stringify({ name })],
      );
      return reply.status(201).send({ data: r.rows[0] });
    },
  );

  app.get("/product-categories/:id", { onRequest: [authenticate] }, async (request, reply) => {
    const { id } = request.params as any;
    const r = await db.query("SELECT * FROM product_category WHERE id = $1", [id]);
    if (r.rowCount === 0) return reply.notFound("Category not found");
    return { data: r.rows[0] };
  });

  app.patch(
    "/product-categories/:id",
    { schema: patchProductCategorySchema, onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { id } = request.params as any;
      const body = request.body as any;
      const sets: string[] = [];
      const params: any[] = [];
      let idx = 1;
      for (const field of ["name", "parent_id", "sort_order"]) {
        if (body[field] !== undefined) {
          sets.push(`${field} = $${idx++}`);
          params.push(body[field]);
        }
      }
      if (sets.length === 0) return reply.badRequest("No fields to update");
      params.push(id);
      const r = await db.query(
        `UPDATE product_category SET ${sets.join(", ")} WHERE id = $${idx} RETURNING *`,
        params,
      );
      if (r.rowCount === 0) return reply.notFound("Category not found");
      return { data: r.rows[0] };
    },
  );

  app.delete(
    "/product-categories/:id",
    { onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { id } = request.params as any;
      const active = await db.query(
        "SELECT id FROM product WHERE category_id = $1 AND is_active = true LIMIT 1",
        [id],
      );
      if (active.rowCount > 0) {
        return reply.code(409).send({
          error: "Conflict",
          message: "Category has active products; deactivate them first",
        });
      }
      const r = await db.query(
        "DELETE FROM product_category WHERE id = $1 RETURNING id",
        [id],
      );
      if (r.rowCount === 0) return reply.notFound("Category not found");
      return { data: { id } };
    },
  );
}
