import { FastifyInstance } from "fastify";

import { actorFromRequest, requireOperator } from "../auth-guards.js";
import { createProductSchema, patchProductSchema } from "../schemas.js";

export async function productRoutes(app: FastifyInstance) {
  const db = (app as any).db;
  const authenticate = (app as any).authenticate;

  app.get("/products", { onRequest: [authenticate] }, async (request) => {
    const { category_id, is_active, limit = 50, offset = 0 } = request.query as any;
    let sql =
      "SELECT p.*, pc.name AS category_name FROM product p LEFT JOIN product_category pc ON p.category_id = pc.id WHERE 1=1";
    const params: any[] = [];
    let idx = 1;
    if (category_id) { sql += ` AND p.category_id = $${idx++}`; params.push(category_id); }
    if (is_active !== undefined) { sql += ` AND p.is_active = $${idx++}`; params.push(is_active === "true"); }
    sql += ` ORDER BY p.name ASC LIMIT $${idx++} OFFSET $${idx++}`;
    params.push(limit, offset);
    const r = await db.query(sql, params);
    return { data: r.rows, count: r.rowCount };
  });

  app.post(
    "/products",
    { schema: createProductSchema, onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const body = request.body as any;
      const r = await db.query(
        `INSERT INTO product
           (name, description, category_id, sku, price_cents, billing_period, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [
          body.name,
          body.description ?? null,
          body.category_id ?? null,
          body.sku ?? null,
          body.price_cents,
          body.billing_period ?? "monthly",
          body.is_active ?? true,
        ],
      );
      await db.query(
        `INSERT INTO activity (account_id, actor, action, entity_type, entity_id, details)
         VALUES (NULL, $1, 'create_product', 'product', $2, $3)`,
        [actorFromRequest(request), r.rows[0].id, JSON.stringify({ name: body.name })],
      );
      return reply.status(201).send({ data: r.rows[0] });
    },
  );

  app.get("/products/:id", { onRequest: [authenticate] }, async (request, reply) => {
    const { id } = request.params as any;
    const r = await db.query(
      `SELECT p.*, pc.name AS category_name
         FROM product p
         LEFT JOIN product_category pc ON p.category_id = pc.id
        WHERE p.id = $1`,
      [id],
    );
    if (r.rowCount === 0) return reply.notFound("Product not found");
    return { data: r.rows[0] };
  });

  app.patch(
    "/products/:id",
    { schema: patchProductSchema, onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { id } = request.params as any;
      const body = request.body as any;
      const sets: string[] = [];
      const params: any[] = [];
      let idx = 1;
      for (const field of [
        "name", "description", "category_id", "sku",
        "price_cents", "billing_period", "is_active",
      ]) {
        if (body[field] !== undefined) {
          sets.push(`${field} = $${idx++}`);
          params.push(body[field]);
        }
      }
      if (sets.length === 0) return reply.badRequest("No fields to update");
      sets.push("updated_at = now()");
      params.push(id);
      const r = await db.query(
        `UPDATE product SET ${sets.join(", ")} WHERE id = $${idx} RETURNING *`,
        params,
      );
      if (r.rowCount === 0) return reply.notFound("Product not found");
      await db.query(
        `INSERT INTO activity (account_id, actor, action, entity_type, entity_id, details)
         VALUES (NULL, $1, 'update_product', 'product', $2, $3)`,
        [actorFromRequest(request), id, JSON.stringify(body)],
      );
      return { data: r.rows[0] };
    },
  );

  app.delete(
    "/products/:id",
    { onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { id } = request.params as any;
      const { hard } = request.query as any;
      if (hard === "true") {
        const subs = await db.query(
          "SELECT id FROM subscription WHERE product_id = $1 LIMIT 1",
          [id],
        );
        if (subs.rowCount > 0) {
          return reply.code(409).send({
            error: "Conflict",
            message: "Product has subscriptions; cannot hard-delete",
          });
        }
        const r = await db.query("DELETE FROM product WHERE id = $1 RETURNING id", [id]);
        if (r.rowCount === 0) return reply.notFound("Product not found");
        return { data: { id } };
      }
      const r = await db.query(
        "UPDATE product SET is_active = false, updated_at = now() WHERE id = $1 RETURNING *",
        [id],
      );
      if (r.rowCount === 0) return reply.notFound("Product not found");
      await db.query(
        `INSERT INTO activity (account_id, actor, action, entity_type, entity_id, details)
         VALUES (NULL, $1, 'deactivate_product', 'product', $2, $3)`,
        [actorFromRequest(request), id, JSON.stringify({})],
      );
      return { data: r.rows[0] };
    },
  );
}
