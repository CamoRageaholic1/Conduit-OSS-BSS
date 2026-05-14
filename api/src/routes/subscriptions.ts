import { FastifyInstance } from "fastify";

export async function subscriptionRoutes(app: FastifyInstance) {
  const db = (app as any).db;

  // ── List subscriptions (optionally by account) ──
  app.get("/subscriptions", async (request) => {
    const { account_id, status, limit = 50, offset = 0 } = request.query as any;

    let query = `
      SELECT s.*, p.name as product_name, p.price_cents,
             a.account_number
      FROM subscription s
      JOIN product p ON s.product_id = p.id
      JOIN account a ON s.account_id = a.id
      WHERE 1=1`;
    const params: any[] = [];
    let idx = 1;

    if (account_id) {
      query += ` AND s.account_id = $${idx++}`;
      params.push(account_id);
    }
    if (status) {
      query += ` AND s.status = $${idx++}`;
      params.push(status);
    }

    query += ` ORDER BY s.started_at DESC LIMIT $${idx++} OFFSET $${idx++}`;
    params.push(limit, offset);

    const result = await db.query(query, params);
    return { data: result.rows, count: result.rowCount };
  });

  // ── Get single subscription ─────────────────
  app.get("/subscriptions/:id", async (request, reply) => {
    const { id } = request.params as any;

    const result = await db.query(
      `SELECT s.*, p.name as product_name, p.price_cents, p.billing_period,
              a.account_number, a.status as account_status,
              sl.address_line1, sl.city, sl.state, sl.zip
       FROM subscription s
       JOIN product p ON s.product_id = p.id
       JOIN account a ON s.account_id = a.id
       LEFT JOIN service_location sl ON s.service_location_id = sl.id
       WHERE s.id = $1`,
      [id]
    );

    if (result.rowCount === 0) return reply.notFound("Subscription not found");
    return { data: result.rows[0] };
  });

  // ── Create subscription ─────────────────────
  app.post("/subscriptions", async (request, reply) => {
    const { account_id, product_id, service_location_id, quantity } =
      request.body as any;

    // Verify account exists and is active-ish
    const acct = await db.query(
      "SELECT id, status FROM account WHERE id = $1",
      [account_id]
    );
    if (acct.rowCount === 0) return reply.notFound("Account not found");

    // Verify product exists and is active
    const prod = await db.query(
      "SELECT id, is_active FROM product WHERE id = $1",
      [product_id]
    );
    if (prod.rowCount === 0) return reply.notFound("Product not found");
    if (!prod.rows[0].is_active) return reply.badRequest("Product is not active");

    const result = await db.query(
      `INSERT INTO subscription (account_id, product_id, service_location_id, quantity, status, started_at)
       VALUES ($1, $2, $3, $4, 'active', NOW())
       RETURNING *`,
      [account_id, product_id, service_location_id, quantity || 1]
    );

    return reply.status(201).send({ data: result.rows[0] });
  });

  // ── Cancel subscription ─────────────────────
  app.post("/subscriptions/:id/cancel", async (request, reply) => {
    const { id } = request.params as any;
    const { effective_date } = request.body as any;

    const result = await db.query(
      `UPDATE subscription
       SET status = 'cancelled', cancelled_at = $2, updated_at = NOW()
       WHERE id = $1 AND status = 'active'
       RETURNING *`,
      [id, effective_date || new Date().toISOString()]
    );

    if (result.rowCount === 0) {
      return reply.badRequest("Subscription not found or not active");
    }

    return { data: result.rows[0] };
  });

  // ── Modify subscription (change product/qty) ──
  app.patch("/subscriptions/:id", async (request, reply) => {
    const { id } = request.params as any;
    const { product_id, quantity } = request.body as any;

    const sets: string[] = [];
    const params: any[] = [];
    let idx = 1;

    if (product_id !== undefined) {
      sets.push(`product_id = $${idx++}`);
      params.push(product_id);
    }
    if (quantity !== undefined) {
      sets.push(`quantity = $${idx++}`);
      params.push(quantity);
    }

    if (sets.length === 0) return reply.badRequest("No fields to update");

    sets.push("updated_at = NOW()");
    params.push(id);

    const result = await db.query(
      `UPDATE subscription SET ${sets.join(", ")} WHERE id = $${idx} AND status = 'active' RETURNING *`,
      params
    );

    if (result.rowCount === 0) {
      return reply.badRequest("Subscription not found or not active");
    }

    return { data: result.rows[0] };
  });
}
