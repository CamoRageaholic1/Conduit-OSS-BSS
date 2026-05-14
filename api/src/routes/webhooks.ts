/**
 * Stripe webhook handler.
 *
 * Receives events from Stripe and updates Conduit's database accordingly.
 * Key events we care about:
 *   - payment_intent.succeeded → mark invoice paid
 *   - payment_intent.payment_failed → mark invoice failed, trigger dunning
 *   - charge.refunded → record refund transaction
 */

import { FastifyInstance } from "fastify";
import { stripe } from "../services/stripe.js";

const WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || "";

export async function webhookRoutes(app: FastifyInstance) {
  const db = (app as any).db;

  // Stripe sends raw body — need to register raw content type
  app.addContentTypeParser(
    "application/json",
    { parseAs: "buffer" },
    (_req: any, body: Buffer, done: (err: Error | null, body?: any) => void) => {
      done(null, body);
    }
  );

  app.post("/stripe", async (request, reply) => {
    const sig = request.headers["stripe-signature"] as string;

    let event;
    try {
      event = stripe.webhooks.constructEvent(
        request.body as Buffer,
        sig,
        WEBHOOK_SECRET
      );
    } catch (err: any) {
      app.log.error(`Webhook signature verification failed: ${err.message}`);
      return reply.status(400).send({ error: "Invalid signature" });
    }

    app.log.info(`Stripe event received: ${event.type} (${event.id})`);

    switch (event.type) {
      case "payment_intent.succeeded": {
        const pi = event.data.object;
        const invoiceId = pi.metadata?.conduit_invoice_id;
        if (invoiceId) {
          await db.query(
            `UPDATE invoice SET status = 'paid', paid_at = NOW(), updated_at = NOW()
             WHERE id = $1 AND status != 'paid'`,
            [invoiceId]
          );
          // Record the transaction
          await db.query(
            `INSERT INTO transaction (invoice_id, amount_cents, type, reference, status)
             VALUES ($1, $2, 'payment', $3, 'completed')
             ON CONFLICT DO NOTHING`,
            [invoiceId, pi.amount, pi.id]
          );
          app.log.info(`Invoice ${invoiceId} marked paid via ${pi.id}`);
        }
        break;
      }

      case "payment_intent.payment_failed": {
        const pi = event.data.object;
        const invoiceId = pi.metadata?.conduit_invoice_id;
        if (invoiceId) {
          await db.query(
            `UPDATE invoice SET status = 'failed', updated_at = NOW()
             WHERE id = $1`,
            [invoiceId]
          );
          // Record failed attempt
          await db.query(
            `INSERT INTO transaction (invoice_id, amount_cents, type, reference, status)
             VALUES ($1, $2, 'payment', $3, 'failed')
             ON CONFLICT DO NOTHING`,
            [invoiceId, pi.amount, pi.id]
          );
          app.log.warn(`Payment failed for invoice ${invoiceId}: ${pi.last_payment_error?.message}`);

          // TODO: trigger dunning workflow via Temporal signal
        }
        break;
      }

      case "charge.refunded": {
        const charge = event.data.object;
        const pi = charge.payment_intent as string;
        if (pi) {
          await db.query(
            `INSERT INTO transaction (amount_cents, type, reference, status)
             VALUES ($1, 'refund', $2, 'completed')
             ON CONFLICT DO NOTHING`,
            [charge.amount_refunded, charge.id]
          );
          app.log.info(`Refund recorded for charge ${charge.id}`);
        }
        break;
      }

      default:
        app.log.debug(`Unhandled event type: ${event.type}`);
    }

    return { received: true };
  });
}
