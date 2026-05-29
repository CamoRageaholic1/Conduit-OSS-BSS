import { FastifyInstance } from "fastify";

import {
  accountLifecycleSchema,
  issueAccountCreditSchema,
} from "../schemas.js";
import {
  actorFromRequest,
  requireAdmin,
  requireOperator,
} from "../auth-guards.js";

export async function accountRoutes(app: FastifyInstance) {
  const db = (app as any).db;
  const authenticate = (app as any).authenticate;

  app.get("/accounts", { onRequest: [authenticate] }, async (request, reply) => {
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

  app.get("/accounts/:id", { onRequest: [authenticate] }, async (request, reply) => {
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

  app.post("/accounts", { onRequest: [authenticate, requireOperator] }, async (request, reply) => {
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

  // ── Account lifecycle actions ───────────────
  // Operator-facing endpoints for manual state changes outside the
  // workflow-driven path. Each one cascades to active subscriptions,
  // writes an activity-log row for audit, and (for now) does NOT call
  // out to Calix -- DB state is the source of truth until that lands.

  app.post("/accounts/:id/suspend", { schema: accountLifecycleSchema, onRequest: [authenticate, requireOperator] }, async (request, reply) => {
    const { id } = request.params as any;
    const { reason } = (request.body ?? {}) as { reason?: string };

    const result = await db.query(
      `UPDATE account
          SET status = 'suspended', suspended_at = now(), updated_at = now()
        WHERE id = $1 AND status NOT IN ('suspended', 'cancelled')
        RETURNING *`,
      [id],
    );
    if (result.rowCount === 0) {
      return reply.badRequest("Account not found or already suspended/cancelled");
    }
    await db.query(
      `UPDATE subscription
          SET status = 'suspended', updated_at = now()
        WHERE account_id = $1 AND status = 'active'`,
      [id],
    );
    await db.query(
      `INSERT INTO activity
           (account_id, actor, action, entity_type, entity_id, details)
       VALUES ($1, $3, 'suspend', 'account', $1, $2)`,
      [id, JSON.stringify({ reason: reason ?? null, source: "manual-api" }), actorFromRequest(request)],
    );
    // TODO(calix): when the real OSS client lands, call it here to drop
    // service. Currently the customer's modem stays online until Calix is
    // told otherwise.
    return { data: result.rows[0] };
  });

  app.post("/accounts/:id/reactivate", { schema: accountLifecycleSchema, onRequest: [authenticate, requireOperator] }, async (request, reply) => {
    const { id } = request.params as any;

    const result = await db.query(
      `UPDATE account
          SET status = 'active', suspended_at = NULL, updated_at = now()
        WHERE id = $1 AND status = 'suspended'
        RETURNING *`,
      [id],
    );
    if (result.rowCount === 0) {
      return reply.badRequest("Account not found or not in suspended state");
    }
    // Bring previously-suspended subscriptions back. Already-cancelled
    // subscriptions stay cancelled -- reactivating those is a separate
    // explicit action.
    await db.query(
      `UPDATE subscription
          SET status = 'active', updated_at = now()
        WHERE account_id = $1 AND status = 'suspended'`,
      [id],
    );
    await db.query(
      `INSERT INTO activity
           (account_id, actor, action, entity_type, entity_id, details)
       VALUES ($1, $2, 'reactivate', 'account', $1, '{}'::jsonb)`,
      [id, actorFromRequest(request)],
    );
    return { data: result.rows[0] };
  });

  // ── Manual account credit ────────────────────
  // Operator-issued credit -- "sorry for the outage" goodwill, or a
  // chargeback adjustment, or a manual correction. Lands in
  // account_credit table with status='pending'; next billing cycle
  // applies it as a negative line item (FIFO with other credits).
  app.post("/accounts/:id/credits", { schema: issueAccountCreditSchema, onRequest: [authenticate, requireOperator] }, async (request, reply) => {
    const { id } = request.params as any;
    const { amount_cents, reason = "manual", description } =
      (request.body ?? {}) as {
        amount_cents?: number;
        reason?: string;
        description?: string;
      };

    if (!amount_cents || amount_cents <= 0) {
      return reply.badRequest("amount_cents is required and must be > 0");
    }

    const acct = await db.query("SELECT id FROM account WHERE id = $1", [id]);
    if (acct.rowCount === 0) return reply.notFound("Account not found");

    const result = await db.query(
      `INSERT INTO account_credit
           (account_id, amount_cents, reason, description, status)
       VALUES ($1, $2, $3, $4, 'pending')
       RETURNING *`,
      [id, amount_cents, reason, description ?? "Manual operator credit"],
    );
    await db.query(
      `INSERT INTO activity
           (account_id, actor, action, entity_type, entity_id, details)
       VALUES ($1, $4, 'issue_credit', 'account_credit', $2, $3)`,
      [id, result.rows[0].id, JSON.stringify({ amount_cents, reason }), actorFromRequest(request)],
    );
    return reply.status(201).send({ data: result.rows[0] });
  });

  // Account activity log -- everything an operator did to this account,
  // newest first. Used by AccountDetail to show the audit timeline.
  app.get("/accounts/:id/activity", { onRequest: [authenticate] }, async (request) => {
    const { id } = request.params as any;
    const { limit = 100, offset = 0 } = request.query as any;
    const result = await db.query(
      `SELECT id, actor, action, entity_type, entity_id, details, created_at
         FROM activity
        WHERE account_id = $1
        ORDER BY created_at DESC
        LIMIT $2 OFFSET $3`,
      [id, limit, offset],
    );
    return { data: result.rows, count: result.rowCount };
  });

  app.get("/accounts/:id/credits", { onRequest: [authenticate] }, async (request) => {
    const { id } = request.params as any;
    const result = await db.query(
      `SELECT * FROM account_credit
        WHERE account_id = $1
        ORDER BY created_at DESC`,
      [id],
    );
    return { data: result.rows, count: result.rowCount };
  });

  app.post("/accounts/:id/cancel", { schema: accountLifecycleSchema, onRequest: [authenticate, requireAdmin] }, async (request, reply) => {
    const { id } = request.params as any;
    const { reason } = (request.body ?? {}) as { reason?: string };

    const result = await db.query(
      `UPDATE account
          SET status = 'cancelled', cancelled_at = now(), updated_at = now()
        WHERE id = $1 AND status != 'cancelled'
        RETURNING *`,
      [id],
    );
    if (result.rowCount === 0) {
      return reply.badRequest("Account not found or already cancelled");
    }
    await db.query(
      `UPDATE subscription
          SET status = 'cancelled', cancelled_at = now(), updated_at = now()
        WHERE account_id = $1 AND status != 'cancelled'`,
      [id],
    );
    await db.query(
      `INSERT INTO activity
           (account_id, actor, action, entity_type, entity_id, details)
       VALUES ($1, $3, 'cancel', 'account', $1, $2)`,
      [id, JSON.stringify({ reason: reason ?? null, source: "manual-api" }), actorFromRequest(request)],
    );
    return { data: result.rows[0] };
  });
}
