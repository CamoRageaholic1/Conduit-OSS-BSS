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
import { Client, WorkflowNotFoundError } from "@temporalio/client";

import { cancelWorkflowSchema } from "../schemas.js";
import { actorFromRequest, requireOperator } from "../auth-guards.js";

export async function dunningRoutes(app: FastifyInstance) {
  const db = (app as any).db;
  const temporal: Client = (app as any).temporal;
  const authenticate = (app as any).authenticate;

  // ── List dunning runs ───────────────────────
  app.get("/dunning/runs", { onRequest: [authenticate] }, async (request) => {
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
  app.get("/dunning/runs/:id", { onRequest: [authenticate] }, async (request, reply) => {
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
  app.get("/dunning/accounts/:id/runs", { onRequest: [authenticate] }, async (request) => {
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

  // ── Cancel a running dunning workflow ──────
  // Terminates the Temporal workflow. The workflow itself doesn't have
  // a cancel_dunning signal (vs ProvisioningWorkflow which does), so we
  // use Temporal's native terminate(). The dunning_run row stays in
  // 'running' status until a follow-up activity flips it; we
  // optimistically update here so the UI reflects the change immediately.
  app.post("/dunning/runs/:id/cancel", { schema: cancelWorkflowSchema, onRequest: [authenticate, requireOperator] }, async (request, reply) => {
    const { id } = request.params as any;
    const { reason } = (request.body ?? {}) as { reason?: string };

    const run = await db.query(
      `SELECT id, account_id, invoice_id, workflow_id, status
         FROM dunning_run WHERE id = $1`,
      [id],
    );
    if (run.rowCount === 0) return reply.notFound("Dunning run not found");
    const r = run.rows[0];
    if (r.status !== "running") {
      return reply.badRequest(`Dunning run is already ${r.status}`);
    }

    try {
      await temporal.workflow.getHandle(r.workflow_id).terminate(
        reason ?? "Operator cancelled via admin UI",
      );
    } catch (err: any) {
      if (!(err instanceof WorkflowNotFoundError)) {
        app.log.warn(`Failed to terminate dunning workflow ${r.workflow_id}: ${err.message}`);
      }
    }

    await db.query(
      `UPDATE dunning_run
          SET status = 'completed', resolution = 'cancelled',
              resolved_at = now(), updated_at = now()
        WHERE id = $1 AND status = 'running'`,
      [id],
    );
    await db.query(
      `INSERT INTO activity
           (account_id, actor, action, entity_type, entity_id, details)
       VALUES ($1, $4, 'cancel_workflow', 'dunning_run', $2, $3)`,
      [r.account_id, id, JSON.stringify({ reason: reason ?? null }), actorFromRequest(request)],
    );
    return { data: { id, status: "completed", resolution: "cancelled" } };
  });
}
