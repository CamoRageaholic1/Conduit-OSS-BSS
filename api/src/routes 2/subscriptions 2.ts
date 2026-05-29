/**
 * Subscription routes with hybrid proration:
 *   - Add new subscription mid-cycle      -> immediate one-off invoice + charge
 *   - Upgrade (PATCH, delta > 0)          -> immediate one-off invoice + charge
 *   - Downgrade (PATCH, delta < 0)        -> queue account_credit for next bill
 *   - Cancel mid-cycle                    -> queue account_credit for next bill
 *
 * Failure handling: subscription changes commit before the Stripe charge.
 * If the charge fails, the one-off invoice goes to 'overdue' and the
 * dunning workflow catches it via the standard webhook path. We don't
 * roll back the subscription change -- the customer asked for it, they
 * should keep it, and they'll be chased for payment normally.
 */

import { FastifyInstance } from "fastify";
import {
  currentBillingPeriod,
  prorateUpgrade,
  prorateDowngrade,
  todayIso,
} from "../services/proration.js";
import { requireOperator } from "../auth-guards.js";

interface AccountForProration {
  account_id: string;
  billing_day: number;
  stripe_customer_id: string | null;
}

export async function subscriptionRoutes(app: FastifyInstance) {
  const db = (app as any).db;
  const authenticate = (app as any).authenticate;

  // Helpers shared across endpoints

  /**
   * Load the account context we need to prorate: id, billing day, Stripe customer.
   * Returns null if the account is missing or has no billing_day set.
   */
  async function loadAccountForProration(
    accountId: string,
  ): Promise<AccountForProration | null> {
    const r = await db.query(
      `SELECT id, billing_day, stripe_customer_id
         FROM account
        WHERE id = $1`,
      [accountId],
    );
    if (r.rowCount === 0) return null;
    const row = r.rows[0];
    if (!row.billing_day) return null;
    return {
      account_id: row.id,
      billing_day: row.billing_day,
      stripe_customer_id: row.stripe_customer_id,
    };
  }

  /**
   * Create a one-off prorated invoice with one line item, then attempt the
   * Stripe charge. Returns { invoice, charged, errorMessage? }.
   *
   * On Stripe failure the invoice is left as 'overdue' so the standard
   * dunning path picks it up via the payment_intent.payment_failed webhook.
   */
  async function issueProratedInvoice(args: {
    account: AccountForProration;
    subscriptionId: string;
    description: string;
    amountCents: number;
    periodStart: string;
    periodEnd: string;
    prorationStart: string;
    prorationEnd: string;
  }): Promise<{ invoice: any; charged: boolean; errorMessage?: string }> {
    const client = await db.connect();
    let invoiceId: string;
    let invoiceNumber: string;
    try {
      await client.query("BEGIN");

      const seqResult = await client.query("SELECT nextval('invoice_number_seq')");
      const seqVal = seqResult.rows[0].nextval;
      const now = new Date();
      invoiceNumber = `INV-${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, "0")}-${String(seqVal).padStart(6, "0")}`;

      const inv = await client.query(
        `INSERT INTO invoice
             (account_id, invoice_number, subtotal_cents, tax_cents,
              total_cents, balance_cents, period_start, period_end,
              due_date, status, issued_at)
         VALUES ($1, $2, $3, 0, $3, $3, $4, $5, CURRENT_DATE, 'issued', now())
         RETURNING *`,
        [args.account.account_id, invoiceNumber, args.amountCents, args.periodStart, args.periodEnd],
      );
      invoiceId = inv.rows[0].id;

      await client.query(
        `INSERT INTO invoice_line
             (invoice_id, subscription_id, description, quantity,
              unit_price_cents, total_cents,
              is_prorated, proration_start, proration_end)
         VALUES ($1, $2, $3, 1, $4, $4, true, $5, $6)`,
        [
          invoiceId,
          args.subscriptionId,
          args.description,
          args.amountCents,
          args.prorationStart,
          args.prorationEnd,
        ],
      );

      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      client.release();
      throw err;
    }
    client.release();

    // Charge via Stripe outside the DB transaction. Skip if no Stripe customer
    // (rare: prorated invoice will sit as 'issued' until billing cycle picks it up).
    if (!args.account.stripe_customer_id) {
      const final = await db.query("SELECT * FROM invoice WHERE id = $1", [invoiceId]);
      return { invoice: final.rows[0], charged: false, errorMessage: "no_stripe_customer" };
    }

    const { chargeInvoice } = await import("../services/stripe.js");

    try {
      const pi = await chargeInvoice({
        customerId: args.account.stripe_customer_id,
        amountCents: args.amountCents,
        invoiceId,
        description: args.description,
      });

      await db.query(
        `UPDATE invoice
            SET status = 'paid', paid_at = now(),
                balance_cents = 0, updated_at = now()
          WHERE id = $1`,
        [invoiceId],
      );
      await db.query(
        `INSERT INTO transaction
             (account_id, invoice_id, amount_cents, txn_type,
              processor, processor_txn_id, idempotency_key, status)
         VALUES ($1, $2, $3, 'payment', 'stripe', $4, $5, 'completed')
         ON CONFLICT (idempotency_key) DO NOTHING`,
        [
          args.account.account_id,
          invoiceId,
          args.amountCents,
          pi.id,
          `conduit-invoice-${invoiceId}`,
        ],
      );

      const final = await db.query("SELECT * FROM invoice WHERE id = $1", [invoiceId]);
      return { invoice: final.rows[0], charged: true };
    } catch (err: any) {
      // Charge failed -- mark invoice overdue. Dunning workflow will pick it up
      // when the Stripe webhook fires payment_intent.payment_failed (if the
      // payment intent was created at all) or via the next billing cycle's
      // retry pass otherwise.
      await db.query(
        `UPDATE invoice SET status = 'overdue', updated_at = now()
          WHERE id = $1 AND status NOT IN ('paid', 'void')`,
        [invoiceId],
      );
      const final = await db.query("SELECT * FROM invoice WHERE id = $1", [invoiceId]);
      return {
        invoice: final.rows[0],
        charged: false,
        errorMessage: err.message || "stripe_error",
      };
    }
  }

  /**
   * Insert an account_credit row for a downgrade or cancellation. Credit is
   * stored as a positive value and applied as a negative line item by the
   * next monthly invoice generation.
   */
  async function queueAccountCredit(args: {
    accountId: string;
    amountCents: number;
    reason: string;
    description: string;
    sourceSubscriptionId: string;
  }) {
    const r = await db.query(
      `INSERT INTO account_credit
           (account_id, amount_cents, reason, description, source_subscription_id)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [
        args.accountId,
        args.amountCents,
        args.reason,
        args.description,
        args.sourceSubscriptionId,
      ],
    );
    return r.rows[0];
  }

  // Endpoints

  // ── List subscriptions (optionally by account) ──
  app.get("/subscriptions", { onRequest: [authenticate] }, async (request) => {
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
  app.get("/subscriptions/:id", { onRequest: [authenticate] }, async (request, reply) => {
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
      [id],
    );

    if (result.rowCount === 0) return reply.notFound("Subscription not found");
    return { data: result.rows[0] };
  });

  // ── Create subscription (with mid-cycle proration if applicable) ──
  app.post("/subscriptions", { onRequest: [authenticate, requireOperator] }, async (request, reply) => {
    const { account_id, product_id, service_location_id, quantity, prorate } =
      request.body as any;

    const acct = await db.query("SELECT id, status FROM account WHERE id = $1", [
      account_id,
    ]);
    if (acct.rowCount === 0) return reply.notFound("Account not found");

    const prod = await db.query(
      "SELECT id, name, price_cents, is_active FROM product WHERE id = $1",
      [product_id],
    );
    if (prod.rowCount === 0) return reply.notFound("Product not found");
    if (!prod.rows[0].is_active) return reply.badRequest("Product is not active");
    const product = prod.rows[0];

    const subResult = await db.query(
      `INSERT INTO subscription
           (account_id, product_id, service_location_id, quantity, status, started_at)
       VALUES ($1, $2, $3, $4, 'active', now())
       RETURNING *`,
      [account_id, product_id, service_location_id, quantity || 1],
    );
    const subscription = subResult.rows[0];

    // Proration is opt-in on add so existing callers / Gaiia import flows
    // aren't surprised by inline charges. New customer-facing flows should
    // pass prorate=true.
    if (prorate !== true) {
      return reply.status(201).send({ data: subscription });
    }

    const account = await loadAccountForProration(account_id);
    if (!account) {
      // Subscription created, but we can't prorate without a billing_day.
      return reply.status(201).send({
        data: subscription,
        proration: { skipped: "account_missing_billing_day" },
      });
    }

    const today = todayIso();
    const period = currentBillingPeriod(new Date(), account.billing_day);
    const monthlyCents = product.price_cents * (quantity || 1);
    const proration = prorateUpgrade(monthlyCents, today, period.start, period.end);

    if (proration.amountCents === 0) {
      return reply.status(201).send({
        data: subscription,
        proration: { skipped: "zero_days_remaining", period },
      });
    }

    const result = await issueProratedInvoice({
      account,
      subscriptionId: subscription.id,
      description: `${product.name} (prorated: ${proration.daysCovered}/${proration.daysInPeriod} days)`,
      amountCents: proration.amountCents,
      periodStart: period.start,
      periodEnd: period.end,
      prorationStart: today,
      prorationEnd: period.end,
    });

    return reply.status(201).send({
      data: subscription,
      proration: {
        amount_cents: proration.amountCents,
        days_covered: proration.daysCovered,
        days_in_period: proration.daysInPeriod,
        invoice: result.invoice,
        charged: result.charged,
        ...(result.errorMessage ? { error: result.errorMessage } : {}),
      },
    });
  });

  // ── Cancel subscription (queues credit for unused portion) ──
  app.post("/subscriptions/:id/cancel", { onRequest: [authenticate, requireOperator] }, async (request, reply) => {
    const { id } = request.params as any;
    const { effective_date, prorate = true } = request.body as any;

    // Fetch current subscription + product + account context up front.
    const subQ = await db.query(
      `SELECT s.id, s.account_id, s.product_id, s.quantity, s.status,
              p.name as product_name, p.price_cents
         FROM subscription s
         JOIN product p ON s.product_id = p.id
        WHERE s.id = $1`,
      [id],
    );
    if (subQ.rowCount === 0 || subQ.rows[0].status !== "active") {
      return reply.badRequest("Subscription not found or not active");
    }
    const sub = subQ.rows[0];

    const result = await db.query(
      `UPDATE subscription
          SET status = 'cancelled', cancelled_at = $2, updated_at = now()
        WHERE id = $1 AND status = 'active'
        RETURNING *`,
      [id, effective_date || new Date().toISOString()],
    );
    if (result.rowCount === 0) {
      return reply.badRequest("Subscription not found or not active");
    }

    if (prorate === false) {
      return { data: result.rows[0] };
    }

    const account = await loadAccountForProration(sub.account_id);
    if (!account) {
      return {
        data: result.rows[0],
        proration: { skipped: "account_missing_billing_day" },
      };
    }

    const today = todayIso();
    const period = currentBillingPeriod(new Date(), account.billing_day);
    const monthlyCents = sub.price_cents * sub.quantity;
    const proration = prorateDowngrade(monthlyCents, today, period.start, period.end);

    if (proration.amountCents === 0) {
      return {
        data: result.rows[0],
        proration: { skipped: "zero_days_remaining", period },
      };
    }

    const credit = await queueAccountCredit({
      accountId: sub.account_id,
      amountCents: proration.amountCents,
      reason: "proration_cancel",
      description: `Credit: ${sub.product_name} cancelled (${proration.daysCovered}/${proration.daysInPeriod} days unused)`,
      sourceSubscriptionId: sub.id,
    });

    return {
      data: result.rows[0],
      proration: {
        amount_cents: proration.amountCents,
        days_covered: proration.daysCovered,
        days_in_period: proration.daysInPeriod,
        credit,
      },
    };
  });

  // ── Modify subscription (change product / qty / both, with proration) ──
  app.patch("/subscriptions/:id", { onRequest: [authenticate, requireOperator] }, async (request, reply) => {
    const { id } = request.params as any;
    const { product_id, quantity, prorate = true } = request.body as any;

    if (product_id === undefined && quantity === undefined) {
      return reply.badRequest("No fields to update");
    }

    // Snapshot current state (we need it for the delta math).
    const beforeQ = await db.query(
      `SELECT s.id, s.account_id, s.product_id, s.quantity, s.status,
              p.name as product_name, p.price_cents
         FROM subscription s
         JOIN product p ON s.product_id = p.id
        WHERE s.id = $1`,
      [id],
    );
    if (beforeQ.rowCount === 0 || beforeQ.rows[0].status !== "active") {
      return reply.badRequest("Subscription not found or not active");
    }
    const before = beforeQ.rows[0];

    // Resolve "new" product context (defaults to current values).
    const newProductId = product_id ?? before.product_id;
    const newQuantity = quantity ?? before.quantity;

    let newProductPrice = before.price_cents;
    let newProductName = before.product_name;
    if (newProductId !== before.product_id) {
      const np = await db.query(
        "SELECT id, name, price_cents, is_active FROM product WHERE id = $1",
        [newProductId],
      );
      if (np.rowCount === 0) return reply.notFound("Product not found");
      if (!np.rows[0].is_active) return reply.badRequest("Product is not active");
      newProductPrice = np.rows[0].price_cents;
      newProductName = np.rows[0].name;
    }

    // Apply the update first.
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
    sets.push("updated_at = now()");
    params.push(id);

    const updated = await db.query(
      `UPDATE subscription SET ${sets.join(", ")}
        WHERE id = $${idx} AND status = 'active'
        RETURNING *`,
      params,
    );
    if (updated.rowCount === 0) {
      return reply.badRequest("Subscription not found or not active");
    }

    if (prorate === false) {
      return { data: updated.rows[0] };
    }

    // Compute monthly delta. Positive = upgrade (customer owes), negative = downgrade.
    const oldMonthlyCents = before.price_cents * before.quantity;
    const newMonthlyCents = newProductPrice * newQuantity;
    const deltaCents = newMonthlyCents - oldMonthlyCents;

    if (deltaCents === 0) {
      return { data: updated.rows[0], proration: { skipped: "no_price_change" } };
    }

    const account = await loadAccountForProration(before.account_id);
    if (!account) {
      return {
        data: updated.rows[0],
        proration: { skipped: "account_missing_billing_day" },
      };
    }

    const today = todayIso();
    const period = currentBillingPeriod(new Date(), account.billing_day);

    if (deltaCents > 0) {
      // Upgrade -> immediate invoice for the delta * remaining factor.
      const proration = prorateUpgrade(deltaCents, today, period.start, period.end);
      if (proration.amountCents === 0) {
        return {
          data: updated.rows[0],
          proration: { skipped: "zero_days_remaining", period },
        };
      }
      const result = await issueProratedInvoice({
        account,
        subscriptionId: id,
        description: `Upgrade to ${newProductName} (prorated: ${proration.daysCovered}/${proration.daysInPeriod} days)`,
        amountCents: proration.amountCents,
        periodStart: period.start,
        periodEnd: period.end,
        prorationStart: today,
        prorationEnd: period.end,
      });
      return {
        data: updated.rows[0],
        proration: {
          kind: "upgrade",
          amount_cents: proration.amountCents,
          days_covered: proration.daysCovered,
          days_in_period: proration.daysInPeriod,
          invoice: result.invoice,
          charged: result.charged,
          ...(result.errorMessage ? { error: result.errorMessage } : {}),
        },
      };
    }

    // Downgrade -> queue credit for |delta| * remaining factor.
    const proration = prorateDowngrade(-deltaCents, today, period.start, period.end);
    if (proration.amountCents === 0) {
      return {
        data: updated.rows[0],
        proration: { skipped: "zero_days_remaining", period },
      };
    }
    const credit = await queueAccountCredit({
      accountId: before.account_id,
      amountCents: proration.amountCents,
      reason: "proration_downgrade",
      description: `Credit: downgrade from ${before.product_name} to ${newProductName} (${proration.daysCovered}/${proration.daysInPeriod} days unused)`,
      sourceSubscriptionId: id,
    });
    return {
      data: updated.rows[0],
      proration: {
        kind: "downgrade",
        amount_cents: proration.amountCents,
        days_covered: proration.daysCovered,
        days_in_period: proration.daysInPeriod,
        credit,
      },
    };
  });
}
