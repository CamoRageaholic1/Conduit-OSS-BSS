import { FastifyInstance } from "fastify";

import { auditListQuerySchema } from "../schemas.js";

interface AuditQuery {
  account_id?: string;
  actor?: string;
  action?: string;
  entity_type?: string;
  entity_id?: string;
  from?: string;
  to?: string;
  q?: string;
  limit?: number;
  offset?: number;
}

export async function auditRoutes(app: FastifyInstance) {
  const db = (app as any).db;
  const authenticate = (app as any).authenticate;

  app.get(
    "/audit",
    { schema: auditListQuerySchema, onRequest: [authenticate] },
    async (request) => {
      const q = request.query as AuditQuery;
      const limit = q.limit ?? 50;
      const offset = q.offset ?? 0;

      const conditions: string[] = [];
      const params: unknown[] = [];
      let idx = 1;

      if (q.account_id !== undefined) {
        if (q.account_id === "null") {
          conditions.push("account_id IS NULL");
        } else {
          conditions.push(`account_id = $${idx++}`);
          params.push(q.account_id);
        }
      }
      if (q.actor) {
        conditions.push(`actor ILIKE $${idx++}`);
        params.push(`%${q.actor}%`);
      }
      if (q.action) {
        conditions.push(`action = $${idx++}`);
        params.push(q.action);
      }
      if (q.entity_type) {
        conditions.push(`entity_type = $${idx++}`);
        params.push(q.entity_type);
      }
      if (q.entity_id) {
        conditions.push(`entity_id = $${idx++}`);
        params.push(q.entity_id);
      }
      if (q.from) {
        conditions.push(`created_at >= $${idx++}`);
        params.push(q.from);
      }
      if (q.to) {
        conditions.push(`created_at <= $${idx++}`);
        params.push(q.to);
      }
      if (q.q) {
        conditions.push(
          `(actor ILIKE $${idx} OR action ILIKE $${idx} OR entity_type ILIKE $${idx} OR details::text ILIKE $${idx})`
        );
        params.push(`%${q.q}%`);
        idx++;
      }

      const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

      const dataResult = await db.query(
        `SELECT * FROM activity ${where} ORDER BY created_at DESC LIMIT $${idx++} OFFSET $${idx++}`,
        [...params, limit, offset]
      );
      const countResult = await db.query(
        `SELECT COUNT(*) FROM activity ${where}`,
        params
      );

      const count = parseInt(countResult.rows[0].count, 10);
      return {
        data: dataResult.rows,
        count,
        has_more: offset + dataResult.rows.length < count,
      };
    }
  );

  app.get(
    "/audit/distinct/actions",
    { onRequest: [authenticate] },
    async () => {
      const result = await db.query(
        "SELECT DISTINCT action FROM activity ORDER BY action ASC"
      );
      return { data: result.rows.map((r: { action: string }) => r.action) };
    }
  );

  app.get(
    "/audit/distinct/entity-types",
    { onRequest: [authenticate] },
    async () => {
      const result = await db.query(
        "SELECT DISTINCT entity_type FROM activity ORDER BY entity_type ASC"
      );
      return { data: result.rows.map((r: { entity_type: string }) => r.entity_type) };
    }
  );

  app.get(
    "/audit/distinct/actors",
    { onRequest: [authenticate] },
    async () => {
      const result = await db.query(
        `SELECT actor FROM activity WHERE actor IS NOT NULL
         GROUP BY actor ORDER BY COUNT(*) DESC LIMIT 50`
      );
      return { data: result.rows.map((r: { actor: string }) => r.actor) };
    }
  );
}
