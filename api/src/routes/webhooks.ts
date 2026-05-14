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
          // Get account_id from the invoice (needed for transaction FK)
          const inv = await db.query(
            "SELECT account_id FROM invoice WHERE id = $1",
            [invoiceId]
          );
          const accountId = inv.rows[0]?.account_id;

          await db.query(
            `UPDATE invoice SET status = 'paid', paid_at = NOW(),
                    balance_cents = 0, updated_at = NOW()
             WHERE id = $1 AND status != 'paid'`,
            [invoiceId]
          );
          // Record the transaction
          if (accountId) {
            await db.query(
              `INSERT INTO transaction
                 (account_id, invoice_id, amount_cents, txn_type,
                  processor, processor_txn_id, idempotency_key, status)
               VALUES ($1, $2, $3, 'payment', 'stripe', $4, $5, 'completed')
               ON CONFLICT (idempotency_key) DO NOTHING`,
              [accountId, invoiceId, pi.amount, pi.id, `stripe-webhook-${pi.id}`]
            );
          }
          app.log.info(`Invoice ${invoiceId} marked paid via ${pi.id}`);
        }
        break;
      }

      case "payment_intent.payment_failed": {
        const pi = event.data.object;
        const invoiceId = pi.metadata?.conduit_invoice_id;
        if (invoiceId) {
          const inv = await db.query(
            "SELECT account_id FROM invoice WHERE id = $1",
            [invoiceId]
          );
          const accountId = inv.rows[0]?.account_id;

          await db.query(
            `UPDATE invoice SET status = 'overdue', updated_at = NOW()
             WHERE id = $1 AND status NOT IN ('paid', 'void')`,
            [invoiceId]
          );
          // Record failed attempt
          if (accountId) {
            await db.query(
              `INSERT INTO transaction
                 (account_id, invoice_id, amount_cents, txn_type,
                  processor, processor_txn_id, idempotency_key, status,
                  failure_reason)
               VALUES ($1, $2, $3, 'payment', 'stripe', $4, $5, 'failed', $6)
               ON CONFLICT (idempotency_key) DO NOTHING`,
              [accountId, invoiceId, pi.amount, pi.id,
               `stripe-webhook-${pi.id}`, pi.last_payment_error?.message]
            );
          }
          app.log.warn(`Payment failed for invoice ${invoiceId}: ${pi.last_payment_error?.message}`);

          // TODO: trigger dunning workflow via Temporal signal
        }
        break;
      }

      case "charge.refunded": {
        const charge = event.data.object;
        const piId = charge.payment_intent as string;
        if (piId) {
          // Look up account from the original payment's invoice
          const txn = await db.query(
            `SELECT account_id, invoice_id FROM transaction
             WHERE processor_txn_id = $1 AND txn_type = 'payment' LIMIT 1`,
            [piId]
          );
          const accountId = txn.rows[0]?.account_id;
          const invoiceId = txn.rows[0]?.invoice_id;

          if (accountId) {
            await db.query(
              `INSERT INTO transaction
                 (account_id, invoice_id, amount_cents, txn_type,
                  processor, processor_txn_id, idempotency_key, status)
               VALUES ($1, $2, $3, 'refund', 'stripe', $4, $5, 'completed')
               ON CONFLICT (idempotency_key) DO NOTHING`,
              [accountId, invoiceId, charge.amount_refunded, charge.id,
               `stripe-refund-${charge.id}`]
            );
          }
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
