import { FastifyInstance } from "fastify";

import { requireOperator } from "../auth-guards.js";

export async function productRoutes(app: FastifyInstance) {
  const db = (app as any).db;
  const authenticate = (app as any).authenticate;

  app.get("/products", { onRequest: [authenticate] }, async (request) => {
    const { category_id, active, limit = 50, offset = 0 } = request.query as any;

    let query = "SELECT p.*, pc.name as category_name FROM product p LEFT JOIN product_category pc ON p.category_id = pc.id WHERE 1=1";
    const params: any[] = [];
    let idx = 1;

    if (category_id) {
      query += ` AND p.category_id = $${idx++}`;
      params.push(category_id);
    }
    if (active !== undefined) {
      query += ` AND p.is_active = $${idx++}`;
      params.push(active === "true");
    }

    query += ` ORDER BY p.name ASC LIMIT $${idx++} OFFSET $${idx++}`;
    params.push(limit, offset);

    const result = await db.query(query, params);
    return { data: result.rows, count: result.rowCount };
  });

  app.get("/products/:id", { onRequest: [authenticate] }, async (request, reply) => {
    const { id } = request.params as any;

    const result = await db.query(
      `SELECT p.*,
              pc.name as category_name,
              json_agg(DISTINCT jsonb_build_object(
                'id', d.id, 'name', d.name, 'type', d.discount_type,
                'value', d.value_cents
              )) FILTER (WHERE d.id IS NOT NULL) AS available_discounts,
              json_agg(DISTINCT jsonb_build_object(
                'id', f.id, 'name', f.name, 'amount', f.amount_cents,
                'recurring', f.is_recurring
              )) FILTER (WHERE f.id IS NOT NULL) AS fees
       FROM product p
       LEFT JOIN product_category pc ON p.category_id = pc.id
       LEFT JOIN discount d ON d.product_id = p.id AND d.is_active = true
       LEFT JOIN fee f ON f.product_id = p.id AND f.is_active = true
       WHERE p.id = $1
       GROUP BY p.id, pc.name`,
      [id]
    );

    if (result.rowCount === 0) return reply.notFound("Product not found");
    return { data: result.rows[0] };
  });

  app.post("/products", { onRequest: [authenticate, requireOperator] }, async (request, reply) => {
    const { name, description, category_id, price_cents, billing_period } =
      request.body as any;

    const result = await db.query(
      `INSERT INTO product (name, description, category_id, price_cents, billing_period)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [name, description, category_id, price_cents, billing_period || "monthly"]
    );

    return reply.status(201).send({ data: result.rows[0] });
  });

  app.patch("/products/:id", { onRequest: [authenticate, requireOperator] }, async (request, reply) => {
    const { id } = request.params as any;
    const { name, description, price_cents, is_active } = request.body as any;

    const sets: string[] = [];
    const params: any[] = [];
    let idx = 1;

    if (name !== undefined) { sets.push(`name = $${idx++}`); params.push(name); }
    if (description !== undefined) { sets.push(`description = $${idx++}`); params.push(description); }
    if (price_cents !== undefined) { sets.push(`price_cents = $${idx++}`); params.push(price_cents); }
    if (is_active !== undefined) { sets.push(`is_active = $${idx++}`); params.push(is_active); }

    if (sets.length === 0) return reply.badRequest("No fields to update");

    sets.push("updated_at = NOW()");
    params.push(id);

    const result = await db.query(
      `UPDATE product SET ${sets.join(", ")} WHERE id = $${idx} RETURNING *`,
      params
    );

    if (result.rowCount === 0) return reply.notFound("Product not found");
    return { data: result.rows[0] };
  });

  app.get("/product-categories", { onRequest: [authenticate] }, async () => {
    const result = await db.query(
      "SELECT * FROM product_category ORDER BY name ASC"
    );
    return { data: result.rows };
  });

  app.post("/product-categories", { onRequest: [authenticate, requireOperator] }, async (request, reply) => {
    const { name, description, parent_id } = request.body as any;
    const result = await db.query(
      `INSERT INTO product_category (name, description, parent_id)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [name, description, parent_id]
    );
    return reply.status(201).send({ data: result.rows[0] });
  });
}
