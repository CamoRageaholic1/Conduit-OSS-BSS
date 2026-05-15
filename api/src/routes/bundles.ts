import { FastifyInstance } from "fastify";

import { actorFromRequest, requireOperator } from "../auth-guards.js";
import {
  createBundleSchema,
  patchBundleSchema,
  addBundleProductSchema,
} from "../schemas.js";

export async function bundleRoutes(app: FastifyInstance) {
  const db = (app as any).db;
  const authenticate = (app as any).authenticate;

  app.get("/bundles", { onRequest: [authenticate] }, async () => {
    const r = await db.query(`
      SELECT b.*,
             COUNT(bp.product_id) AS product_count
        FROM bundle b
        LEFT JOIN bundle_product bp ON bp.bundle_id = b.id
       GROUP BY b.id
       ORDER BY b.name ASC
    `);
    return { data: r.rows, count: r.rowCount };
  });

  app.post(
    "/bundles",
    { schema: createBundleSchema, onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { name, description, discount_pct, is_active } = request.body as any;
      const r = await db.query(
        `INSERT INTO bundle (name, description, discount_pct, is_active)
         VALUES ($1, $2, $3, $4) RETURNING *`,
        [name, description ?? null, discount_pct ?? null, is_active ?? true],
      );
      await db.query(
        `INSERT INTO activity (account_id, actor, action, entity_type, entity_id, details)
         VALUES (NULL, $1, 'create_bundle', 'bundle', $2, $3)`,
        [actorFromRequest(request), r.rows[0].id, JSON.stringify({ name })],
      );
      return reply.status(201).send({ data: r.rows[0] });
    },
  );

  app.get("/bundles/:id", { onRequest: [authenticate] }, async (request, reply) => {
    const { id } = request.params as any;
    const bundle = await db.query("SELECT * FROM bundle WHERE id = $1", [id]);
    if (bundle.rowCount === 0) return reply.notFound("Bundle not found");
    const products = await db.query(
      `SELECT bp.*, p.name AS product_name, p.price_cents, p.billing_period
         FROM bundle_product bp
         JOIN product p ON p.id = bp.product_id
        WHERE bp.bundle_id = $1`,
      [id],
    );
    return { data: { ...bundle.rows[0], products: products.rows } };
  });

  app.patch(
    "/bundles/:id",
    { schema: patchBundleSchema, onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { id } = request.params as any;
      const body = request.body as any;
      const sets: string[] = [];
      const params: any[] = [];
      let idx = 1;
      for (const field of ["name", "description", "discount_pct", "is_active"]) {
        if (body[field] !== undefined) {
          sets.push(`${field} = $${idx++}`);
          params.push(body[field]);
        }
      }
      if (sets.length === 0) return reply.badRequest("No fields to update");
      params.push(id);
      const r = await db.query(
        `UPDATE bundle SET ${sets.join(", ")} WHERE id = $${idx} RETURNING *`,
        params,
      );
      if (r.rowCount === 0) return reply.notFound("Bundle not found");
      return { data: r.rows[0] };
    },
  );

  app.delete(
    "/bundles/:id",
    { onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { id } = request.params as any;
      const subs = await db.query(
        "SELECT id FROM subscription WHERE bundle_id = $1 LIMIT 1",
        [id],
      );
      if (subs.rowCount > 0) {
        return reply.code(409).send({
          error: "Conflict",
          message: "Bundle is referenced by active subscriptions",
        });
      }
      const r = await db.query("DELETE FROM bundle WHERE id = $1 RETURNING id", [id]);
      if (r.rowCount === 0) return reply.notFound("Bundle not found");
      return { data: { id } };
    },
  );

  app.post(
    "/bundles/:id/products",
    { schema: addBundleProductSchema, onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { id } = request.params as any;
      const { product_id } = request.body as any;
      const bundle = await db.query("SELECT id FROM bundle WHERE id = $1", [id]);
      if (bundle.rowCount === 0) return reply.notFound("Bundle not found");
      try {
        const r = await db.query(
          `INSERT INTO bundle_product (bundle_id, product_id) VALUES ($1, $2) RETURNING *`,
          [id, product_id],
        );
        return reply.status(201).send({ data: r.rows[0] });
      } catch (err: any) {
        if (err.code === "23505") {
          return reply.code(409).send({ error: "Conflict", message: "Product already in bundle" });
        }
        throw err;
      }
    },
  );

  app.delete(
    "/bundles/:bundleId/products/:productId",
    { onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { bundleId, productId } = request.params as any;
      const r = await db.query(
        "DELETE FROM bundle_product WHERE bundle_id = $1 AND product_id = $2 RETURNING *",
        [bundleId, productId],
      );
      if (r.rowCount === 0) return reply.notFound("Bundle product not found");
      return { data: { bundle_id: bundleId, product_id: productId } };
    },
  );
}
