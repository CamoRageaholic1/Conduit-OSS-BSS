/**
 * In-process event dispatcher for outbound webhooks.
 *
 * eventBus.emit() is fire-and-forget: it enqueues webhook_delivery rows
 * and kicks off async HTTP POSTs without blocking the caller.
 *
 * Retry policy (v1): one immediate attempt. If the delivery fails, the row
 * is marked 'failed' and logged. Automated retry is a future enhancement
 * (TODO: drive retries via a Temporal workflow listening on failed rows).
 *
 * HMAC signing: each POST is signed with HMAC-SHA256 using the subscription's
 * signing_secret. Signature is sent as `X-Conduit-Signature: sha256=<hex>`.
 */

import { createHmac, randomUUID } from "crypto";
import type { Pool } from "pg";

export type EventType =
  | "ticket.created"
  | "ticket.transitioned"
  | "dispatch.scheduled"
  | "dispatch.completed"
  | "invoice.paid"
  | "account.created";

export interface EmitOptions {
  db: Pool;
  /** Optional stable correlation ID. Defaults to a new UUID. */
  eventId?: string;
}

function computeHmac(secret: string, body: string): string {
  return createHmac("sha256", secret).update(body).digest("hex");
}

async function deliverOne(
  db: Pool,
  deliveryId: string,
  subscriptionId: string,
  url: string,
  signingSecret: string,
  eventType: string,
  bodyJson: string,
): Promise<void> {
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
        "X-Conduit-Delivery": deliveryId,
      },
      body: bodyJson,
      signal: controller.signal,
    });
    httpStatus = res.status;
    responseBody = (await res.text()).slice(0, 4096);
    if (res.ok) {
      status = "success";
    } else {
      errorMessage = `Non-2xx response: ${res.status}`;
    }
  } catch (err: unknown) {
    errorMessage = err instanceof Error ? err.message : String(err);
  } finally {
    clearTimeout(timeout);
  }

  await db.query(
    `UPDATE webhook_delivery
        SET status = $1, http_status = $2, response_body = $3,
            error_message = $4, delivered_at = CASE WHEN $1 = 'success' THEN now() ELSE NULL END
      WHERE id = $5`,
    [status, httpStatus, responseBody, errorMessage, deliveryId],
  );
}

async function dispatchEvent(
  db: Pool,
  eventType: EventType,
  payload: Record<string, unknown>,
  eventId: string,
): Promise<void> {
  // Find active subscriptions that match this event type
  const subs = await db.query(
    `SELECT id, url, signing_secret
       FROM webhook_subscription
      WHERE is_active = TRUE
        AND ($1 = ANY(event_types) OR '*' = ANY(event_types))`,
    [eventType],
  );

  if (subs.rowCount === 0) return;

  const bodyJson = JSON.stringify({ event_type: eventType, event_id: eventId, payload });

  for (const sub of subs.rows) {
    // Insert delivery row as 'pending' first
    const dr = await db.query(
      `INSERT INTO webhook_delivery
           (subscription_id, event_type, event_id, payload, status)
       VALUES ($1, $2, $3, $4, 'pending')
       RETURNING id`,
      [sub.id, eventType, eventId, JSON.stringify({ event_type: eventType, event_id: eventId, payload })],
    );
    const deliveryId: string = dr.rows[0].id;

    // Fire without awaiting -- error captured inside deliverOne
    void deliverOne(db, deliveryId, sub.id, sub.url, sub.signing_secret, eventType, bodyJson);
  }
}

export const eventBus = {
  emit(
    eventType: EventType,
    payload: Record<string, unknown>,
    opts: EmitOptions,
  ): void {
    const eventId = opts.eventId ?? randomUUID();
    // Do not block the caller -- dispatch runs fully async
    void dispatchEvent(opts.db, eventType, payload, eventId).catch((err) => {
      console.error(`[eventBus] dispatch error for ${eventType}:`, err);
    });
  },
};

// Exported for tests
export { computeHmac, deliverOne };
