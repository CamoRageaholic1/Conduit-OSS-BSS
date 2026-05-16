/**
 * Integrations routes.
 *
 *   GET    /api-keys                           list API keys
 *   POST   /api-keys                           create (returns plaintext once)
 *   POST   /api-keys/:id/revoke                revoke
 *   DELETE /api-keys/:id                       hard delete (only if already revoked)
 *
 *   GET    /webhook-subscriptions              list
 *   POST   /webhook-subscriptions              create (returns signing_secret once)
 *   PATCH  /webhook-subscriptions/:id          update
 *   DELETE /webhook-subscriptions/:id          hard delete + cascade
 *   POST   /webhook-subscriptions/:id/test     fire a test delivery
 *
 *   GET    /webhook-deliveries                 paginated history (filter by subscription_id)
 *   GET    /webhook-deliveries/:id             detail
 *   POST   /webhook-deliveries/:id/retry       re-fire (new row, same event_id)
 *
 * Auth: requireOperator for reads, requireAdmin for writes/deletes.
 * URL validation: https required in production; http://localhost allowed in dev.
 */

import { randomBytes, randomUUID } from "crypto";
import type { FastifyInstance } from "fastify";

import {
  createApiKeySchema,
  createWebhookSubscriptionSchema,
  patchWebhookSubscriptionSchema,
} from "../schemas.js";
import { actorFromRequest, requireAdmin, requireOperator } from "../auth-guards.js";
import { generateApiKey } from "../services/api-key-auth.js";
import { computeHmac } from "../services/events.js";

const IS_PROD = process.env.NODE_ENV === "production";

function validateUrl(url: string, reply: any): boolean {
  try {
    const parsed = new URL(url);
    if (IS_PROD && parsed.protocol !== "https:") {
      reply.badRequest("Webhook URL must use HTTPS in production");
      return false;
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      reply.badRequest("Webhook URL must use http or https");
      return false;
    }
    if (IS_PROD && parsed.hostname === "localhost") {
      reply.badRequest("localhost URLs are not allowed in production");
      return false;
    }
  } catch {
    reply.badRequest("Invalid URL");
    return false;
  }
  return true;
}

export async function integrationRoutes(app: FastifyInstance) {
  const db = (app as any).db;
  const authenticate = (app as any).authenticate;

  // ── API Keys ─────────────────────────────────────────────────────────

  app.get(
    "/api-keys",
    { onRequest: [authenticate, requireOperator] },
    async () => {
      const r = await db.query(
        `SELECT id, name, prefix, scopes, created_by, expires_at,
                last_used_at, revoked_at, notes, created_at, updated_at
           FROM api_key
          ORDER BY created_at DESC`,
      );
      return { data: r.rows, count: r.rowCount };
    },
  );

  app.post(
    "/api-keys",
    { schema: createApiKeySchema, onRequest: [authenticate, requireAdmin] },
    async (request, reply) => {
      const body = request.body as any;
      const { plaintext, prefix, hash } = generateApiKey();
      const actor = actorFromRequest(request);

      const r = await db.query(
        `INSERT INTO api_key (name, prefix, hash, scopes, created_by, expires_at, notes)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id, name, prefix, scopes, created_by, expires_at,
                   last_used_at, revoked_at, notes, created_at, updated_at`,
        [
          body.name,
          prefix,
          hash,
          body.scopes,
          actor,
          body.expires_at ?? null,
          body.notes ?? null,
        ],
      );

      return reply.status(201).send({
        data: r.rows[0],
        plaintext_token: plaintext,
      });
    },
  );

  app.post(
    "/api-keys/:id/revoke",
    { onRequest: [authenticate, requireAdmin] },
    async (request, reply) => {
      const { id } = request.params as any;
      const r = await db.query(
        `UPDATE api_key SET revoked_at = now(), updated_at = now()
          WHERE id = $1 AND revoked_at IS NULL
          RETURNING id`,
        [id],
      );
      if (r.rowCount === 0) {
        return reply.notFound("API key not found or already revoked");
      }
      return { data: { id } };
    },
  );

  app.delete(
    "/api-keys/:id",
    { onRequest: [authenticate, requireAdmin] },
    async (request, reply) => {
      const { id } = request.params as any;
      // Must be revoked first
      const check = await db.query(
        `SELECT revoked_at FROM api_key WHERE id = $1`,
        [id],
      );
      if (check.rowCount === 0) return reply.notFound("API key not found");
      if (!check.rows[0].revoked_at) {
        return reply.badRequest("API key must be revoked before deletion");
      }
      await db.query(`DELETE FROM api_key WHERE id = $1`, [id]);
      return reply.status(204).send();
    },
  );

  // ── Webhook Subscriptions ─────────────────────────────────────────────

  app.get(
    "/webhook-subscriptions",
    { onRequest: [authenticate, requireOperator] },
    async () => {
      const r = await db.query(
        `SELECT id, name, url, event_types, is_active,
                description, created_by, created_at, updated_at
           FROM webhook_subscription
          ORDER BY created_at DESC`,
      );
      return { data: r.rows, count: r.rowCount };
    },
  );

  app.post(
    "/webhook-subscriptions",
    {
      schema: createWebhookSubscriptionSchema,
      onRequest: [authenticate, requireAdmin],
    },
    async (request, reply) => {
      const body = request.body as any;
      if (!validateUrl(body.url, reply)) return;

      const signingSecret = randomBytes(32).toString("hex");
      const actor = actorFromRequest(request);

      const r = await db.query(
        `INSERT INTO webhook_subscription
             (name, url, signing_secret, event_types, description, created_by)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, name, url, event_types, is_active,
                   description, created_by, created_at, updated_at`,
        [
          body.name,
          body.url,
          signingSecret,
          body.event_types,
          body.description ?? null,
          actor,
        ],
      );

      return reply.status(201).send({
        data: r.rows[0],
        signing_secret: signingSecret,
      });
    },
  );

  app.patch(
    "/webhook-subscriptions/:id",
    {
      schema: patchWebhookSubscriptionSchema,
      onRequest: [authenticate, requireAdmin],
    },
    async (request, reply) => {
      const { id } = request.params as any;
      const body = request.body as any;

      if (body.url && !validateUrl(body.url, reply)) return;

      const sets: string[] = [];
      const params: any[] = [];
      let idx = 1;

      for (const field of ["name", "url", "event_types", "is_active", "description"]) {
        if (body[field] !== undefined) {
          sets.push(`${field} = $${idx++}`);
          params.push(body[field]);
        }
      }
      if (sets.length === 0) return reply.badRequest("No fields to update");

      sets.push("updated_at = now()");
      params.push(id);

      const r = await db.query(
        `UPDATE webhook_subscription SET ${sets.join(", ")} WHERE id = $${idx}
         RETURNING id, name, url, event_types, is_active,
                   description, created_by, created_at, updated_at`,
        params,
      );
      if (r.rowCount === 0) return reply.notFound("Webhook subscription not found");
      return { data: r.rows[0] };
    },
  );

  app.delete(
    "/webhook-subscriptions/:id",
    { onRequest: [authenticate, requireAdmin] },
    async (request, reply) => {
      const { id } = request.params as any;
      const r = await db.query(
        `DELETE FROM webhook_subscription WHERE id = $1 RETURNING id`,
        [id],
      );
      if (r.rowCount === 0) return reply.notFound("Webhook subscription not found");
      return reply.status(204).send();
    },
  );

  app.post(
    "/webhook-subscriptions/:id/test",
    { onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { id } = request.params as any;
      const sub = await db.query(
        `SELECT id, url, signing_secret FROM webhook_subscription WHERE id = $1`,
        [id],
      );
      if (sub.rowCount === 0) return reply.notFound("Webhook subscription not found");
      const { url, signing_secret: signingSecret } = sub.rows[0];

      const eventId = randomUUID();
      const eventType = "test";
      const payload = { message: "Test delivery from Conduit", timestamp: new Date().toISOString() };
      const bodyJson = JSON.stringify({ event_type: eventType, event_id: eventId, payload });

      // Insert delivery row
      const dr = await db.query(
        `INSERT INTO webhook_delivery
             (subscription_id, event_type, event_id, payload, status)
         VALUES ($1, $2, $3, $4, 'pending')
         RETURNING *`,
        [id, eventType, eventId, JSON.stringify({ event_type: eventType, event_id: eventId, payload })],
      );
      const delivery = dr.rows[0];

      // Fire synchronously for the test endpoint so we can return the result
      const sig = computeHmac(signingSecret, bodyJson);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10_000);

      let httpStatus: number | null = null;
      let responseBody: string | null = null;
      let errorMessage: string | null = null;
      let status: "success" | "failed" = "failed";

      try {
        const res = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Conduit-Signature": `sha256=${sig}`,
            "X-Conduit-Event": eventType,
            "X-Conduit-Delivery": delivery.id,
          },
          body: bodyJson,
          signal: controller.signal,
        });
        httpStatus = res.status;
        responseBody = (await res.text()).slice(0, 4096);
        status = res.ok ? "success" : "failed";
        if (!res.ok) errorMessage = `Non-2xx response: ${res.status}`;
      } catch (err: unknown) {
        errorMessage = err instanceof Error ? err.message : String(err);
      } finally {
        clearTimeout(timeout);
      }

      const updated = await db.query(
        `UPDATE webhook_delivery
            SET status = $1, http_status = $2, response_body = $3,
                error_message = $4, delivered_at = CASE WHEN $1 = 'success' THEN now() ELSE NULL END
          WHERE id = $5
          RETURNING *`,
        [status, httpStatus, responseBody, errorMessage, delivery.id],
      );

      return { data: updated.rows[0] };
    },
  );

  // ── Webhook Deliveries ────────────────────────────────────────────────

  app.get(
    "/webhook-deliveries",
    { onRequest: [authenticate, requireOperator] },
    async (request) => {
      const q = request.query as any;
      const limit = Math.min(parseInt(q.limit) || 50, 200);
      const offset = parseInt(q.offset) || 0;

      let sql = `SELECT id, subscription_id, event_type, event_id,
                        status, http_status, attempt, error_message,
                        triggered_at, delivered_at
                   FROM webhook_delivery WHERE 1=1`;
      const params: any[] = [];
      let idx = 1;

      if (q.subscription_id) {
        sql += ` AND subscription_id = $${idx++}`;
        params.push(q.subscription_id);
      }
      if (q.status) {
        sql += ` AND status = $${idx++}`;
        params.push(q.status);
      }

      sql += ` ORDER BY triggered_at DESC LIMIT $${idx++} OFFSET $${idx++}`;
      params.push(limit, offset);

      const r = await db.query(sql, params);
      return { data: r.rows, count: r.rowCount };
    },
  );

  app.get(
    "/webhook-deliveries/:id",
    { onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { id } = request.params as any;
      const r = await db.query(
        `SELECT * FROM webhook_delivery WHERE id = $1`,
        [id],
      );
      if (r.rowCount === 0) return reply.notFound("Webhook delivery not found");
      return { data: r.rows[0] };
    },
  );

  app.post(
    "/webhook-deliveries/:id/retry",
    { onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { id } = request.params as any;
      const orig = await db.query(
        `SELECT wd.*, ws.url, ws.signing_secret
           FROM webhook_delivery wd
           JOIN webhook_subscription ws ON ws.id = wd.subscription_id
          WHERE wd.id = $1`,
        [id],
      );
      if (orig.rowCount === 0) return reply.notFound("Delivery not found");
      const src = orig.rows[0];

      // Determine attempt number
      const attemptRes = await db.query(
        `SELECT COALESCE(MAX(attempt), 0) + 1 AS next
           FROM webhook_delivery
          WHERE event_id = $1`,
        [src.event_id],
      );
      const attempt: number = attemptRes.rows[0].next;

      // Insert new delivery row
      const dr = await db.query(
        `INSERT INTO webhook_delivery
             (subscription_id, event_type, event_id, payload, status, attempt)
         VALUES ($1, $2, $3, $4, 'pending', $5)
         RETURNING *`,
        [src.subscription_id, src.event_type, src.event_id, src.payload, attempt],
      );
      const delivery = dr.rows[0];

      const bodyJson = JSON.stringify(src.payload);
      const sig = computeHmac(src.signing_secret, bodyJson);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10_000);

      let httpStatus: number | null = null;
      let responseBody: string | null = null;
      let errorMessage: string | null = null;
      let status: "success" | "failed" = "failed";

      try {
        const res = await fetch(src.url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Conduit-Signature": `sha256=${sig}`,
            "X-Conduit-Event": src.event_type,
            "X-Conduit-Delivery": delivery.id,
          },
          body: bodyJson,
          signal: controller.signal,
        });
        httpStatus = res.status;
        responseBody = (await res.text()).slice(0, 4096);
        status = res.ok ? "success" : "failed";
        if (!res.ok) errorMessage = `Non-2xx response: ${res.status}`;
      } catch (err: unknown) {
        errorMessage = err instanceof Error ? err.message : String(err);
      } finally {
        clearTimeout(timeout);
      }

      const updated = await db.query(
        `UPDATE webhook_delivery
            SET status = $1, http_status = $2, response_body = $3,
                error_message = $4, delivered_at = CASE WHEN $1 = 'success' THEN now() ELSE NULL END
          WHERE id = $5
          RETURNING *`,
        [status, httpStatus, responseBody, errorMessage, delivery.id],
      );

      return reply.status(201).send({ data: updated.rows[0] });
    },
  );
}
