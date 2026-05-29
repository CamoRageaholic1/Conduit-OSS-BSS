import { FastifyInstance } from "fastify";
import {
  createCustomer,
  findCustomerByAccountId,
  attachPaymentMethod,
  listPaymentMethods,
} from "../services/stripe.js";

import { requireOperator } from "../auth-guards.js";

export async function paymentMethodRoutes(app: FastifyInstance) {
  const db = (app as any).db;
  const authenticate = (app as any).authenticate;

  // ── List payment methods for an account ─────
  app.get("/accounts/:accountId/payment-methods", { onRequest: [authenticate] }, async (request, reply) => {
    const { accountId } = request.params as any;

    // Get Stripe customer ID from account
    const acct = await db.query(
      "SELECT stripe_customer_id FROM account WHERE id = $1",
      [accountId]
    );

    if (acct.rowCount === 0) return reply.notFound("Account not found");
    if (!acct.rows[0].stripe_customer_id) {
      return { data: [], message: "No Stripe customer linked" };
    }

    const methods = await listPaymentMethods(acct.rows[0].stripe_customer_id);
    return {
      data: methods.data.map((pm) => ({
        id: pm.id,
        brand: pm.card?.brand,
        last4: pm.card?.last4,
        exp_month: pm.card?.exp_month,
        exp_year: pm.card?.exp_year,
      })),
    };
  });

  // ── Link Stripe customer to account ─────────
  // Call this when setting up billing for an account.
  // If a Stripe customer already exists, returns it.
  app.post("/accounts/:accountId/stripe-customer", { onRequest: [authenticate, requireOperator] }, async (request, reply) => {
    const { accountId } = request.params as any;

    const acct = await db.query(
      "SELECT id, account_number, stripe_customer_id FROM account WHERE id = $1",
      [accountId]
    );

    if (acct.rowCount === 0) return reply.notFound("Account not found");

    // Already linked?
    if (acct.rows[0].stripe_customer_id) {
      return { data: { stripe_customer_id: acct.rows[0].stripe_customer_id } };
    }

    // Get primary contact for email/name
    const contact = await db.query(
      "SELECT email, first_name, last_name FROM contact WHERE account_id = $1 AND is_primary = true LIMIT 1",
      [accountId]
    );

    const email = contact.rows[0]?.email || "";
    const name = contact.rows[0]
      ? `${contact.rows[0].first_name} ${contact.rows[0].last_name}`
      : acct.rows[0].account_number;

    const customer = await createCustomer({
      accountId,
      email,
      name,
      accountNumber: acct.rows[0].account_number,
    });

    // Store Stripe customer ID on the account
    await db.query(
      "UPDATE account SET stripe_customer_id = $1, updated_at = NOW() WHERE id = $2",
      [customer.id, accountId]
    );

    return reply.status(201).send({
      data: { stripe_customer_id: customer.id },
    });
  });

  // ── Attach payment method to account ────────
  // Frontend collects card via Stripe.js → gets a payment method ID → sends here.
  app.post("/accounts/:accountId/payment-methods", { onRequest: [authenticate, requireOperator] }, async (request, reply) => {
    const { accountId } = request.params as any;
    const { payment_method_id } = request.body as any;

    if (!payment_method_id) {
      return reply.badRequest("payment_method_id is required");
    }

    const acct = await db.query(
      "SELECT stripe_customer_id FROM account WHERE id = $1",
      [accountId]
    );

    if (acct.rowCount === 0) return reply.notFound("Account not found");
    if (!acct.rows[0].stripe_customer_id) {
      return reply.badRequest("Account has no Stripe customer. Create one first.");
    }

    const pm = await attachPaymentMethod(
      acct.rows[0].stripe_customer_id,
      payment_method_id
    );

    // Also record in our payment_method table for local queries
    await db.query(
      `INSERT INTO payment_method (account_id, type, provider, provider_token, is_default)
       VALUES ($1, 'card', 'stripe', $2, true)
       ON CONFLICT DO NOTHING`,
      [accountId, pm.id]
    );

    return reply.status(201).send({
      data: {
        id: pm.id,
        brand: pm.card?.brand,
        last4: pm.card?.last4,
      },
    });
  });
}
