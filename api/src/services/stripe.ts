/**
 * Stripe service — handles payment processing for Conduit BSS.
 */

import Stripe from "stripe";

// Lazy-init: don't construct the Stripe client at module load. Tests that
// don't touch Stripe shouldn't have to set STRIPE_SECRET_KEY just to
// import this module, and a misconfigured prod boot should fail at the
// first Stripe call (where the stack trace is meaningful) rather than at
// `import Stripe from "..."` (which is opaque).
let _stripe: Stripe | null = null;
function getStripe(): Stripe {
  if (_stripe) return _stripe;
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) {
    throw new Error(
      "STRIPE_SECRET_KEY is not set -- cannot make Stripe API calls. " +
        "Set it in your environment or .env file.",
    );
  }
  _stripe = new Stripe(key, {
    appInfo: { name: "Conduit BSS", version: "0.1.0" },
  });
  return _stripe;
}

// Exported as a Proxy so existing call sites that import `stripe`
// directly (e.g. webhooks.ts uses `stripe.webhooks.constructEvent`)
// keep working without rewrites. Property access on `stripe.x` triggers
// getStripe() on first use.
export const stripe = new Proxy({} as Stripe, {
  get(_target, prop, receiver) {
    return Reflect.get(getStripe(), prop, receiver);
  },
});

export async function createCustomer(params: {
  accountId: string;
  email: string;
  name: string;
  accountNumber: string;
}) {
  return stripe.customers.create({
    email: params.email,
    name: params.name,
    metadata: {
      conduit_account_id: params.accountId,
      account_number: params.accountNumber,
    },
  });
}

export async function findCustomerByAccountId(accountId: string) {
  const customers = await stripe.customers.search({
    query: `metadata["conduit_account_id"]:"${accountId}"`,
  });
  return customers.data[0] || null;
}

export async function attachPaymentMethod(
  customerId: string,
  paymentMethodId: string
) {
  const pm = await stripe.paymentMethods.attach(paymentMethodId, {
    customer: customerId,
  });

  await stripe.customers.update(customerId, {
    invoice_settings: { default_payment_method: paymentMethodId },
  });

  return pm;
}

export async function listPaymentMethods(customerId: string) {
  return stripe.paymentMethods.list({
    customer: customerId,
    type: "card",
  });
}

export async function chargeInvoice(params: {
  customerId: string;
  amountCents: number;
  invoiceId: string;
  description: string;
  paymentMethodId?: string;
}) {
  return stripe.paymentIntents.create(
    {
      amount: params.amountCents,
      currency: "usd",
      customer: params.customerId,
      payment_method: params.paymentMethodId,
      off_session: true,
      confirm: true,
      description: params.description,
      metadata: {
        conduit_invoice_id: params.invoiceId,
      },
    },
    {
      idempotencyKey: `conduit-invoice-${params.invoiceId}`,
    }
  );
}

export async function refundCharge(
  paymentIntentId: string,
  amountCents?: number,
  idempotencyKey?: string,
) {
  return stripe.refunds.create(
    {
      payment_intent: paymentIntentId,
      ...(amountCents ? { amount: amountCents } : {}),
    },
    {
      // Without an idempotency key, a double-click on the operator UI
      // would issue two real refunds. The caller derives a deterministic
      // key (refund-{invoice}-{amount}) so retries are safe.
      idempotencyKey: idempotencyKey ?? `refund-${paymentIntentId}-${amountCents ?? "full"}`,
    },
  );
}
