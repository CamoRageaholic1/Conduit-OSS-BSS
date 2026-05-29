/**
 * New-order intake routes.
 *
 *  POST /api/v1/accounts/order
 *    Kick off a ProvisioningWorkflow. Body is the full order intake --
 *    customer + service location + product (later). Returns 202 with the
 *    workflow handle so the caller can poll status.
 *
 * The workflow is per-account (workflow_id = "provisioning-{account_id}")
 * once the account exists; until the create_account_from_order activity
 * runs we don't yet know the account id, so we use a temporary order-
 * scoped workflow_id that gets correlated via the account_number.
 *
 * Calix webhook intake (when the real Calix client lands) will live in
 * webhooks.ts; that webhook will look up the provisioning_run row by
 * calix_job_id and signal the workflow's calix_activated handler.
 */

import { FastifyInstance } from "fastify";
import { Client, WorkflowNotFoundError } from "@temporalio/client";

import { cancelWorkflowSchema, createOrderSchema } from "../schemas.js";
import { actorFromRequest, requireOperator } from "../auth-guards.js";

const TASK_QUEUE = "conduit-main";

interface OrderBody {
  account_number: string;
  first_name: string;
  last_name: string;
  email?: string;
  phone?: string;
  address_line1: string;
  city: string;
  state: string;
  zip: string;
  country?: string;
  billing_day?: number;
  account_type?: "residential" | "small_business" | "enterprise";
  // Optional: pre-existing Stripe customer ID. If provided, the new account
  // is linked to that customer immediately. If not, the account is created
  // without Stripe linkage and an operator (or a later workflow step) can
  // wire one up via POST /accounts/:id/stripe-customer.
  stripe_customer_id?: string;
  // For tests: compress the Calix-wait timeout. Defaults to 7 days.
  calix_timeout_days?: number;
}

export async function orderRoutes(app: FastifyInstance) {
  const temporal: Client = (app as any).temporal;
  const authenticate = (app as any).authenticate;

  app.post("/accounts/order", { schema: createOrderSchema, onRequest: [authenticate, requireOperator] }, async (request, reply) => {
    const body = request.body as OrderBody;

    // Minimal validation -- fastify schema validation can come later.
    const required: (keyof OrderBody)[] = [
      "account_number",
      "first_name",
      "last_name",
      "address_line1",
      "city",
      "state",
      "zip",
    ];
    for (const f of required) {
      if (!body?.[f]) return reply.badRequest(`Missing required field: ${f}`);
    }

    // workflow_id keyed by account_number -- deterministic so duplicate
    // submits are idempotent (Temporal rejects the second start).
    const workflowId = `provisioning-order-${body.account_number}`;

    try {
      const handle = await temporal.workflow.start("ProvisioningWorkflow", {
        taskQueue: TASK_QUEUE,
        workflowId,
        args: [
          {
            order: {
              account_number: body.account_number,
              first_name: body.first_name,
              last_name: body.last_name,
              email: body.email,
              phone: body.phone,
              address_line1: body.address_line1,
              city: body.city,
              state: body.state,
              zip: body.zip,
              country: body.country,
              billing_day: body.billing_day,
              account_type: body.account_type,
              stripe_customer_id: body.stripe_customer_id,
            },
            ...(body.calix_timeout_days !== undefined
              ? { calix_timeout_days: body.calix_timeout_days }
              : {}),
          },
        ],
      });

      app.log.info(`Started provisioning workflow: ${workflowId}`);
      return reply.status(202).send({
        data: {
          workflow_id: workflowId,
          run_id: handle.firstExecutionRunId,
          account_number: body.account_number,
          status: "started",
        },
      });
    } catch (err: any) {
      if (err.name === "WorkflowExecutionAlreadyStartedError") {
        return reply.status(200).send({
          data: {
            workflow_id: workflowId,
            account_number: body.account_number,
            status: "already_running",
          },
        });
      }
      throw err;
    }
  });

  // Read endpoint for the admin UI to inspect provisioning_run rows.
  // Same shape as /dunning/runs and /billing/runs.
  app.get("/provisioning/runs", { onRequest: [authenticate] }, async (request) => {
    const db = (app as any).db;
    const { limit = 50, offset = 0, status, stage } = request.query as any;

    let query = "SELECT * FROM provisioning_run WHERE 1=1";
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
    query += ` ORDER BY started_at DESC LIMIT $${idx++} OFFSET $${idx++}`;
    params.push(limit, offset);

    const result = await db.query(query, params);
    return { data: result.rows, count: result.rowCount };
  });

  app.get("/provisioning/accounts/:id/runs", { onRequest: [authenticate] }, async (request) => {
    const db = (app as any).db;
    const { id } = request.params as any;
    const result = await db.query(
      `SELECT * FROM provisioning_run
        WHERE account_id = $1
        ORDER BY started_at DESC`,
      [id],
    );
    return { data: result.rows, count: result.rowCount };
  });

  // Cancel a running provisioning workflow via its cancel_provisioning
  // signal (so the workflow exits cleanly and writes resolution='cancelled'
  // to dunning_run itself, instead of hard-terminating).
  app.post("/provisioning/runs/:id/cancel", { schema: cancelWorkflowSchema, onRequest: [authenticate, requireOperator] }, async (request, reply) => {
    const db = (app as any).db;
    const { id } = request.params as any;
    const { reason } = (request.body ?? {}) as { reason?: string };

    const run = await db.query(
      `SELECT id, account_id, workflow_id, status FROM provisioning_run WHERE id = $1`,
      [id],
    );
    if (run.rowCount === 0) return reply.notFound("Provisioning run not found");
    const r = run.rows[0];
    if (r.status !== "running") {
      return reply.badRequest(`Provisioning run is already ${r.status}`);
    }

    try {
      await temporal.workflow
        .getHandle(r.workflow_id)
        .signal("cancel_provisioning");
    } catch (err: any) {
      if (err instanceof WorkflowNotFoundError) {
        // Workflow is already gone -- just update DB to reflect cancellation.
        app.log.warn(`Provisioning workflow ${r.workflow_id} not found; marking run cancelled anyway`);
      } else {
        return reply.status(502).send({
          error: "Failed to signal workflow",
          message: err.message ?? String(err),
        });
      }
    }
    await db.query(
      `INSERT INTO activity
           (account_id, actor, action, entity_type, entity_id, details)
       VALUES ($1, $4, 'cancel_workflow', 'provisioning_run', $2, $3)`,
      [r.account_id, id, JSON.stringify({ reason: reason ?? null }), actorFromRequest(request)],
    );
    return { data: { id, status: "cancelling" } };
  });

  app.get("/provisioning/runs/:id", { onRequest: [authenticate] }, async (request, reply) => {
    const db = (app as any).db;
    const { id } = request.params as any;
    const result = await db.query(
      `SELECT p.*, a.account_number, a.status AS account_status
         FROM provisioning_run p
         JOIN account a ON p.account_id = a.id
        WHERE p.id = $1`,
      [id],
    );
    if (result.rowCount === 0) return reply.notFound("Provisioning run not found");
    return { data: result.rows[0] };
  });
}
