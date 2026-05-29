/**
 * Billing cycle management routes.
 *
 * - POST /billing/run          — trigger a billing cycle for a specific billing_day
 * - POST /billing/schedule     — create/update the Temporal schedule for daily billing
 * - GET  /billing/runs         — list billing run history
 * - GET  /billing/runs/:id     — get a single billing run with stats
 */

import { FastifyInstance } from "fastify";
import { Client } from "@temporalio/client";

import { requireOperator } from "../auth-guards.js";

export async function billingRoutes(app: FastifyInstance) {
  const db = (app as any).db;
  const temporal: Client = (app as any).temporal;
  const authenticate = (app as any).authenticate;

  // ── Trigger billing cycle manually ──────────
  app.post("/billing/run", { onRequest: [authenticate, requireOperator] }, async (request, reply) => {
    const {
      billing_day,
      period_start,
      period_end,
    } = request.body as any;

    if (!billing_day || billing_day < 1 || billing_day > 28) {
      return reply.badRequest("billing_day is required (1-28)");
    }

    const today = new Date().toISOString().slice(0, 10);
    const workflowId = `billing-cycle-${today}-day${billing_day}`;

    try {
      const handle = await temporal.workflow.start("BillingCycleWorkflow", {
        taskQueue: "conduit-main",
        workflowId,
        args: [
          {
            billing_day,
            period_start: period_start || null,
            period_end: period_end || null,
          },
        ],
      });

      app.log.info(`Started billing cycle workflow: ${workflowId}`);
      return reply.status(202).send({
        data: {
          workflow_id: workflowId,
          run_id: handle.firstExecutionRunId,
          billing_day,
          status: "started",
        },
      });
    } catch (err: any) {
      // If workflow already running (same ID), that's fine — idempotent
      if (err.name === "WorkflowExecutionAlreadyStartedError") {
        return reply.status(200).send({
          data: {
            workflow_id: workflowId,
            billing_day,
            status: "already_running",
          },
        });
      }
      throw err;
    }
  });

  // ── Create/update daily billing schedule ────
  app.post("/billing/schedule", { onRequest: [authenticate, requireOperator] }, async (request, reply) => {
    const { cron = "0 6 * * *" } = request.body as any;

    // Temporal schedules fire with the billing_day = today's day of month.
    // We schedule 28 separate workflows? No — one schedule, one workflow.
    // The workflow itself determines billing_day from the current date.
    // But accounts have different billing_days, so we actually need
    // one schedule tick per day that processes today's billing_day cohort.

    const scheduleId = "conduit-daily-billing";

    try {
      // Try to create schedule
      await temporal.schedule.create({
        scheduleId,
        spec: {
          cronExpressions: [cron],
        },
        action: {
          type: "startWorkflow",
          workflowType: "BillingCycleWorkflow",
          taskQueue: "conduit-main",
          args: [
            {
              // billing_day will be calculated from the execution date
              // by the workflow, but we pass today's day as default
              billing_day: new Date().getDate(),
            },
          ],
        },
      });

      app.log.info(`Created billing schedule: ${scheduleId} (${cron})`);
      return reply.status(201).send({
        data: {
          schedule_id: scheduleId,
          cron,
          status: "created",
        },
      });
    } catch (err: any) {
      if (err.message?.includes("already exists")) {
        // Update existing schedule
        const handle = temporal.schedule.getHandle(scheduleId);
        await handle.update((prev) => ({
          ...prev,
          spec: { cronExpressions: [cron] },
        }));

        return reply.status(200).send({
          data: {
            schedule_id: scheduleId,
            cron,
            status: "updated",
          },
        });
      }
      throw err;
    }
  });

  // ── List billing runs ───────────────────────
  app.get("/billing/runs", { onRequest: [authenticate] }, async (request) => {
    const { limit = 20, offset = 0, status } = request.query as any;

    let query = "SELECT * FROM billing_run WHERE 1=1";
    const params: any[] = [];
    let idx = 1;

    if (status) {
      query += ` AND status = $${idx++}`;
      params.push(status);
    }

    query += ` ORDER BY run_date DESC, billing_day LIMIT $${idx++} OFFSET $${idx++}`;
    params.push(limit, offset);

    const result = await db.query(query, params);
    return { data: result.rows, count: result.rowCount };
  });

  // ── Get single billing run ──────────────────
  app.get("/billing/runs/:id", { onRequest: [authenticate] }, async (request, reply) => {
    const { id } = request.params as any;

    const result = await db.query(
      "SELECT * FROM billing_run WHERE id = $1",
      [id]
    );

    if (result.rowCount === 0) return reply.notFound("Billing run not found");
    return { data: result.rows[0] };
  });
}
