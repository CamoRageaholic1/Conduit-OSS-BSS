import { FastifyInstance } from "fastify";

export async function accountRoutes(app: FastifyInstance) {
  const db = (app as any).db;

  app.get("/accounts", async (request, reply) => {
    const { status, type, limit = 50, offset = 0 } = request.query as any;

    let query = "SELECT * FROM account WHERE 1=1";
    const params: any[] = [];
    let paramIdx = 1;

    if (status) {
      query += ` AND status = $${paramIdx++}`;
      params.push(status);
    }
    if (type) {
      query += ` AND account_type = $${paramIdx++}`;
      params.push(type);
    }

    query += ` ORDER BY created_at DESC LIMIT $${paramIdx++} OFFSET $${paramIdx++}`;
    params.push(limit, offset);

    const result = await db.query(query, params);
    return { data: result.rows, count: result.rowCount };
  });

  app.get("/accounts/:id", async (request, reply) => {
    const { id } = request.params as any;

    const result = await db.query(
      `SELECT a.*,
              json_agg(DISTINCT jsonb_build_object(
                'id', c.id, 'first_name', c.first_name,
                'last_name', c.last_name, 'email', c.email,
                'is_primary', c.is_primary
              )) FILTER (WHERE c.id IS NOT NULL) AS contacts,
              json_agg(DISTINCT jsonb_build_object(
                'id', s.id, 'product_id', s.product_id,
                'status', s.status, 'started_at', s.started_at
              )) FILTER (WHERE s.id IS NOT NULL) AS subscriptions
       FROM account a
       LEFT JOIN contact c ON c.account_id = a.id
       LEFT JOIN subscription s ON s.account_id = a.id
       WHERE a.id = $1
       GROUP BY a.id`,
      [id]
    );

    if (result.rowCount === 0) {
      return reply.notFound("Account not found");
    }

    return { data: result.rows[0] };
  });

  app.post("/accounts", async (request, reply) => {
    const { account_number, account_type, service_location_id } =
      request.body as any;

    const result = await db.query(
      `INSERT INTO account (account_number, account_type, service_location_id)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [account_number, account_type || "residential", service_location_id]
    );

    return reply.status(201).send({ data: result.rows[0] });
  });
}
