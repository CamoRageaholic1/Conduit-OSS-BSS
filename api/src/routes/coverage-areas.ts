import { FastifyInstance } from "fastify";

import {
  coverageCheckQuerySchema,
  createCoverageAreaSchema,
  linkProductToCoverageAreaSchema,
  patchCoverageAreaSchema,
} from "../schemas.js";
import { requireOperator } from "../auth-guards.js";

interface GeoJsonPolygon {
  type: "Polygon";
  coordinates: number[][][];
}

function toWkt(polygon: GeoJsonPolygon): string {
  const ring = polygon.coordinates[0]
    .map(([lng, lat]) => `${lng} ${lat}`)
    .join(", ");
  return `POLYGON((${ring}))`;
}

export async function coverageAreaRoutes(app: FastifyInstance) {
  const db = (app as any).db;
  const authenticate = (app as any).authenticate;

  app.get(
    "/coverage-areas",
    { onRequest: [authenticate] },
    async (request) => {
      const { active } = request.query as { active?: string };
      const params: unknown[] = [];
      let where = "";
      if (active === "true") { where = "WHERE ca.is_active = TRUE"; }
      if (active === "false") { where = "WHERE ca.is_active = FALSE"; }

      const rows = await db.query(
        `SELECT
           ca.id, ca.name, ca.slug, ca.is_active, ca.notes, ca.created_at, ca.updated_at,
           COUNT(pc.product_id)::int AS product_count,
           ROUND(ST_Area(ca.boundary::geography)::numeric, 2) AS area_sqm
         FROM coverage_area ca
         LEFT JOIN product_coverage pc ON pc.coverage_area_id = ca.id
         ${where}
         GROUP BY ca.id
         ORDER BY ca.name`,
        params,
      );
      return { data: rows.rows, count: rows.rowCount };
    },
  );

  app.post(
    "/coverage-areas",
    { schema: createCoverageAreaSchema, onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { name, slug, polygon, notes, is_active } = request.body as {
        name: string;
        slug: string;
        polygon: GeoJsonPolygon;
        notes?: string;
        is_active?: boolean;
      };
      const wkt = toWkt(polygon);
      const r = await db.query(
        `INSERT INTO coverage_area (name, slug, boundary, notes, is_active)
         VALUES ($1, $2, ST_GeomFromText($3, 4326), $4, $5)
         RETURNING id, name, slug, is_active, notes, created_at`,
        [name, slug, wkt, notes ?? null, is_active ?? true],
      );
      return reply.status(201).send({ data: r.rows[0] });
    },
  );

  app.get(
    "/coverage-areas/check",
    { schema: coverageCheckQuerySchema, onRequest: [authenticate] },
    async (request) => {
      const { lat, lng } = request.query as { lat: number; lng: number };
      const areaRows = await db.query(
        `SELECT coverage_area_id FROM coverage_areas_for_point($1, $2)`,
        [lng, lat],
      );
      const areaIds: string[] = areaRows.rows.map((r: any) => r.coverage_area_id);
      let productIds: string[] = [];
      if (areaIds.length > 0) {
        const pRows = await db.query(
          `SELECT DISTINCT product_id FROM product_coverage WHERE coverage_area_id = ANY($1::uuid[])`,
          [areaIds],
        );
        productIds = pRows.rows.map((r: any) => r.product_id);
      }
      return { in_coverage: areaIds.length > 0, area_ids: areaIds, available_product_ids: productIds };
    },
  );

  app.get(
    "/coverage-areas/:id",
    { onRequest: [authenticate] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const r = await db.query(
        `SELECT
           ca.id, ca.name, ca.slug, ca.is_active, ca.notes, ca.created_at, ca.updated_at,
           ROUND(ST_Area(ca.boundary::geography)::numeric, 2) AS area_sqm
         FROM coverage_area ca WHERE ca.id = $1`,
        [id],
      );
      if (r.rowCount === 0) return reply.notFound("Coverage area not found");

      const products = await db.query(
        `SELECT p.id, p.name, p.price_cents, p.billing_period, pc.override_price_cents
         FROM product_coverage pc
         JOIN product p ON p.id = pc.product_id
         WHERE pc.coverage_area_id = $1`,
        [id],
      );
      return { data: { ...r.rows[0], products: products.rows } };
    },
  );

  app.patch(
    "/coverage-areas/:id",
    { schema: patchCoverageAreaSchema, onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as {
        name?: string;
        slug?: string;
        is_active?: boolean;
        notes?: string | null;
        polygon?: GeoJsonPolygon;
      };

      const sets: string[] = [];
      const vals: unknown[] = [];
      let idx = 1;

      if (body.name !== undefined) { sets.push(`name = $${idx++}`); vals.push(body.name); }
      if (body.slug !== undefined) { sets.push(`slug = $${idx++}`); vals.push(body.slug); }
      if (body.is_active !== undefined) { sets.push(`is_active = $${idx++}`); vals.push(body.is_active); }
      if (body.notes !== undefined) { sets.push(`notes = $${idx++}`); vals.push(body.notes); }
      if (body.polygon !== undefined) {
        sets.push(`boundary = ST_GeomFromText($${idx++}, 4326)`);
        vals.push(toWkt(body.polygon));
      }
      if (sets.length === 0) return reply.badRequest("No fields to update");

      sets.push(`updated_at = now()`);
      vals.push(id);
      const r = await db.query(
        `UPDATE coverage_area SET ${sets.join(", ")} WHERE id = $${idx} RETURNING id, name, slug, is_active, notes, updated_at`,
        vals,
      );
      if (r.rowCount === 0) return reply.notFound("Coverage area not found");
      return { data: r.rows[0] };
    },
  );

  app.delete(
    "/coverage-areas/:id",
    { onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const { hard } = request.query as { hard?: string };

      if (hard === "true") {
        const sub = await db.query(
          `SELECT s.id FROM subscription s
           JOIN product_coverage pc ON pc.product_id = s.product_id
           WHERE pc.coverage_area_id = $1 AND s.status NOT IN ('cancelled') LIMIT 1`,
          [id],
        );
        if (sub.rowCount > 0) {
          return reply.status(422).send({ error: "Cannot hard-delete: active subscriptions reference products in this area" });
        }
        await db.query(`DELETE FROM coverage_area WHERE id = $1`, [id]);
        return { data: { id, deleted: true } };
      }

      const r = await db.query(
        `UPDATE coverage_area SET is_active = FALSE, updated_at = now() WHERE id = $1 RETURNING id`,
        [id],
      );
      if (r.rowCount === 0) return reply.notFound("Coverage area not found");
      return { data: { id, is_active: false } };
    },
  );

  app.post(
    "/coverage-areas/:id/products",
    { schema: linkProductToCoverageAreaSchema, onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const { product_id, override_price_cents } = request.body as {
        product_id: string;
        override_price_cents?: number;
      };

      const area = await db.query(`SELECT id FROM coverage_area WHERE id = $1`, [id]);
      if (area.rowCount === 0) return reply.notFound("Coverage area not found");

      await db.query(
        `INSERT INTO product_coverage (coverage_area_id, product_id, override_price_cents)
         VALUES ($1, $2, $3)
         ON CONFLICT (product_id, coverage_area_id)
         DO UPDATE SET override_price_cents = EXCLUDED.override_price_cents`,
        [id, product_id, override_price_cents ?? null],
      );
      return reply.status(201).send({ data: { coverage_area_id: id, product_id } });
    },
  );

  app.delete(
    "/coverage-areas/:id/products/:productId",
    { onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { id, productId } = request.params as { id: string; productId: string };
      const r = await db.query(
        `DELETE FROM product_coverage WHERE coverage_area_id = $1 AND product_id = $2`,
        [id, productId],
      );
      if (r.rowCount === 0) return reply.notFound("Product link not found");
      return { data: { coverage_area_id: id, product_id: productId, unlinked: true } };
    },
  );
}
