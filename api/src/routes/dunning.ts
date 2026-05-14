/**
 * Dunning visibility routes.
 *
 * Read-only endpoints for operator UI / oncall to inspect the dunning chain.
 * Workflow execution itself is webhook-driven (see webhooks.ts) and per-invoice
 * idempotent (workflow_id = "dunning-{invoice_id}"), so there is no manual
 * trigger endpoint here -- duplicate dunnings are not a thing we want to allow.
 *
 *  GET  /dunning/runs                -- list, filter by status / account_id / stage
 *  GET  /dunning/runs/:id            -- single run with the linked invoice + account
 *  GET  /dunning/accounts/:id/runs   -- all dunning history for an account
 */

import { FastifyInstance } from "fastify";

export async function dunningRoutes(app: FastifyInstance) {
  const db = (app as any).db;

  // ── List dunning runs ───────────────────────
  app.get("/dunning/runs", async (request) => {
    const {
      limit = 50,
      offset = 0,
      status,
      stage,
      account_id,
    } = request.query as any;

    let query = "SELECT * FROM dunning_run WHERE 1=1";
    const params: any[] = [];
    let idx = 1;

    if (status) {
      query += ` AND status = $${idx++}`;
      params.push(status);
    }
    if (stage) {
      query += ` AND current_stage = $${idx++}`;
      params.push(stage);
    }
    if (account_id) {
      query += ` AND account_id = $${idx++}`;
      params.push(account_id);
    }

    query += ` ORDER BY started_at DESC LIMIT $${idx++} OFFSET $${idx++}`;
    params.push(limit, offset);

    const result = await db.query(query, params);
    return { data: result.rows, count: result.rowCount };
  });

  // ── Get single dunning run with linked entities ──
  app.get("/dunning/runs/:id", async (request, reply) => {
    const { id } = request.params as any;

    const result = await db.query(
      `SELECT d.*,
              i.invoice_number, i.total_cents, i.balance_cents,
              i.status AS invoice_status, i.due_date,
              a.account_number, a.status AS account_status
         FROM dunning_run d
         JOIN invoice i ON d.invoice_id = i.id
         JOIN account a ON d.account_id = a.id
        WHERE d.id = $1`,
      [id]
    );

    if (result.rowCount === 0) return reply.notFound("Dunning run not found");
    return { data: result.rows[0] };
  });

  // ── All dunning history for one account ─────
  app.get("/dunning/accounts/:id/runs", async (request) => {
    const { id } = request.params as any;

    const result = await db.query(
      `SELECT d.*, i.invoice_number, i.total_cents
         FROM dunning_run d
         JOIN invoice i ON d.invoice_id = i.id
        WHERE d.account_id = $1
        ORDER BY d.started_at DESC`,
      [id]
    );
    return { data: result.rows, count: result.rowCount };
  });
}
