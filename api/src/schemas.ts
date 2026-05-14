/**
 * Shared Fastify JSON Schemas.
 *
 * Attached to routes via the `schema` option so Fastify auto-validates
 * incoming bodies + params + querystrings. Validation failures return
 * 400 with a structured `errors` array pointing at the offending field
 * instead of bubbling through to handler code as `undefined` and
 * throwing 500.
 *
 * The schemas here cover the highest-stakes endpoints -- ones that
 * move money or change account state. Read-side endpoints are still
 * unvalidated (queries pass-through to SQL which has its own type
 * checks) and we'll fill them in if a real bug ever surfaces from it.
 */

// Reusable patterns
const uuid = { type: "string", format: "uuid" } as const;
const positiveInteger = { type: "integer", minimum: 1 } as const;
const positiveCents = { type: "integer", minimum: 1 } as const;

// Invoice: refund
export const refundInvoiceSchema = {
  body: {
    type: "object",
    additionalProperties: false,
    properties: {
      amount_cents: positiveCents,
      reason: { type: "string", maxLength: 500 },
    },
  },
  params: {
    type: "object",
    required: ["id"],
    properties: { id: uuid },
  },
} as const;

// Invoice: mark-paid (manual)
export const markInvoicePaidSchema = {
  body: {
    type: "object",
    additionalProperties: false,
    properties: {
      method: {
        type: "string",
        enum: ["check", "cash", "ach", "wire", "manual"],
      },
      reference: { type: "string", maxLength: 200 },
    },
  },
  params: {
    type: "object",
    required: ["id"],
    properties: { id: uuid },
  },
} as const;

// Account credit issuance
export const issueAccountCreditSchema = {
  body: {
    type: "object",
    required: ["amount_cents"],
    additionalProperties: false,
    properties: {
      amount_cents: positiveCents,
      reason: { type: "string", maxLength: 100 },
      description: { type: "string", maxLength: 500 },
    },
  },
  params: {
    type: "object",
    required: ["id"],
    properties: { id: uuid },
  },
} as const;

// Account lifecycle (suspend / reactivate / cancel)
export const accountLifecycleSchema = {
  body: {
    type: "object",
    additionalProperties: false,
    properties: {
      reason: { type: "string", maxLength: 500 },
    },
  },
  params: {
    type: "object",
    required: ["id"],
    properties: { id: uuid },
  },
} as const;

// Workflow cancellation (dunning / provisioning)
export const cancelWorkflowSchema = {
  body: {
    type: "object",
    additionalProperties: false,
    properties: {
      reason: { type: "string", maxLength: 500 },
    },
  },
  params: {
    type: "object",
    required: ["id"],
    properties: { id: uuid },
  },
} as const;

// Order intake
export const createOrderSchema = {
  body: {
    type: "object",
    required: [
      "account_number",
      "first_name",
      "last_name",
      "address_line1",
      "city",
      "state",
      "zip",
    ],
    additionalProperties: false,
    properties: {
      account_number: { type: "string", minLength: 1, maxLength: 50 },
      first_name: { type: "string", minLength: 1, maxLength: 100 },
      last_name: { type: "string", minLength: 1, maxLength: 100 },
      email: { type: "string", format: "email" },
      phone: { type: "string", maxLength: 50 },
      address_line1: { type: "string", minLength: 1, maxLength: 200 },
      city: { type: "string", minLength: 1, maxLength: 100 },
      state: { type: "string", minLength: 2, maxLength: 2 },
      zip: { type: "string", minLength: 5, maxLength: 10 },
      country: { type: "string", maxLength: 2 },
      billing_day: { type: "integer", minimum: 1, maximum: 28 },
      account_type: {
        type: "string",
        enum: ["residential", "small_business", "enterprise"],
      },
      stripe_customer_id: { type: "string", pattern: "^cus_[A-Za-z0-9]+$" },
      calix_timeout_days: { type: "number", minimum: 0, maximum: 30 },
    },
  },
} as const;

// Subscription create (POST /subscriptions)
export const createSubscriptionSchema = {
  body: {
    type: "object",
    required: ["account_id", "product_id"],
    additionalProperties: false,
    properties: {
      account_id: uuid,
      product_id: uuid,
      service_location_id: uuid,
      quantity: positiveInteger,
      prorate: { type: "boolean" },
    },
  },
} as const;
