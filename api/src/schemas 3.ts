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

// Tickets
const ticketType = {
  type: "string",
  enum: [
    "support", "billing_dispute", "outage", "install_request",
    "equipment_swap", "cancellation_request", "change_request", "internal",
  ],
} as const;
const ticketPriority = {
  type: "string",
  enum: ["low", "normal", "high", "urgent"],
} as const;
const ticketSource = {
  type: "string",
  enum: ["phone", "email", "web", "sms", "walk_in", "internal", "workflow"],
} as const;
const ticketStatus = {
  type: "string",
  enum: [
    "new", "assigned", "in_progress", "pending_customer",
    "resolved", "closed", "reopened",
  ],
} as const;

export const createTicketSchema = {
  body: {
    type: "object",
    required: ["type", "source", "subject"],
    additionalProperties: false,
    properties: {
      type: ticketType,
      priority: ticketPriority,
      source: ticketSource,
      subject: { type: "string", minLength: 1, maxLength: 200 },
      description: { type: "string", maxLength: 5000 },
      account_id: uuid,
      service_location_id: uuid,
      linked_invoice_id: uuid,
      linked_subscription_id: uuid,
      parent_ticket_id: uuid,
      assigned_queue: { type: "string", maxLength: 50 },
      assigned_to: uuid,
    },
  },
} as const;

export const patchTicketSchema = {
  body: {
    type: "object",
    additionalProperties: false,
    properties: {
      priority: ticketPriority,
      assigned_queue: { type: ["string", "null"], maxLength: 50 },
      assigned_to: { oneOf: [uuid, { type: "null" }] },
      subject: { type: "string", minLength: 1, maxLength: 200 },
      description: { type: "string", maxLength: 5000 },
      parent_ticket_id: { oneOf: [uuid, { type: "null" }] },
    },
  },
  params: { type: "object", required: ["id"], properties: { id: uuid } },
} as const;

export const transitionTicketSchema = {
  body: {
    type: "object",
    required: ["to"],
    additionalProperties: false,
    properties: {
      to: ticketStatus,
      comment: { type: "string", maxLength: 5000 },
    },
  },
  params: { type: "object", required: ["id"], properties: { id: uuid } },
} as const;

export const addTicketCommentSchema = {
  body: {
    type: "object",
    required: ["body"],
    additionalProperties: false,
    properties: {
      body: { type: "string", minLength: 1, maxLength: 5000 },
      is_customer_visible: { type: "boolean" },
    },
  },
  params: { type: "object", required: ["id"], properties: { id: uuid } },
} as const;

// Technicians
const technicianStatus = {
  type: "string",
  enum: ["active", "on_leave", "inactive"],
} as const;

export const createTechnicianSchema = {
  body: {
    type: "object",
    required: ["employee_number", "first_name", "last_name"],
    additionalProperties: false,
    properties: {
      employee_number: { type: "string", minLength: 1, maxLength: 50 },
      first_name: { type: "string", minLength: 1, maxLength: 100 },
      last_name: { type: "string", minLength: 1, maxLength: 100 },
      email: { type: "string", format: "email" },
      phone: { type: "string", maxLength: 50 },
      status: technicianStatus,
      skills: { type: "array", items: { type: "string" } },
      home_service_location_id: uuid,
      notes: { type: "string", maxLength: 2000 },
    },
  },
} as const;

export const patchTechnicianSchema = {
  body: {
    type: "object",
    additionalProperties: false,
    properties: {
      first_name: { type: "string", minLength: 1, maxLength: 100 },
      last_name: { type: "string", minLength: 1, maxLength: 100 },
      email: { oneOf: [{ type: "string", format: "email" }, { type: "null" }] },
      phone: { oneOf: [{ type: "string", maxLength: 50 }, { type: "null" }] },
      status: technicianStatus,
      skills: { type: "array", items: { type: "string" } },
      notes: { oneOf: [{ type: "string", maxLength: 2000 }, { type: "null" }] },
    },
  },
  params: { type: "object", required: ["id"], properties: { id: uuid } },
} as const;

// Dispatch
const dispatchStatus = {
  type: "string",
  enum: ["scheduled", "en_route", "on_site", "completed", "cancelled", "no_show"],
} as const;

export const createDispatchSchema = {
  body: {
    type: "object",
    required: ["technician_id", "scheduled_start", "scheduled_end"],
    additionalProperties: false,
    properties: {
      technician_id: uuid,
      scheduled_start: { type: "string", format: "date-time" },
      scheduled_end: { type: "string", format: "date-time" },
      notes: { type: "string", maxLength: 2000 },
    },
  },
  params: { type: "object", required: ["id"], properties: { id: uuid } },
} as const;

export const patchDispatchSchema = {
  body: {
    type: "object",
    additionalProperties: false,
    properties: {
      technician_id: uuid,
      scheduled_start: { type: "string", format: "date-time" },
      scheduled_end: { type: "string", format: "date-time" },
      notes: { oneOf: [{ type: "string", maxLength: 2000 }, { type: "null" }] },
    },
  },
  params: { type: "object", required: ["id"], properties: { id: uuid } },
} as const;

export const transitionDispatchSchema = {
  body: {
    type: "object",
    required: ["to"],
    additionalProperties: false,
    properties: {
      to: dispatchStatus,
      note: { type: "string", maxLength: 2000 },
    },
  },
  params: { type: "object", required: ["id"], properties: { id: uuid } },
} as const;

// ── Audit log ─────────────────────────────────────────────────────────

export const auditListQuerySchema = {
  querystring: {
    type: "object",
    additionalProperties: false,
    properties: {
      account_id:  { type: "string" },
      actor:       { type: "string" },
      action:      { type: "string" },
      entity_type: { type: "string" },
      entity_id:   { type: "string", format: "uuid" },
      from:        { type: "string", format: "date-time" },
      to:          { type: "string", format: "date-time" },
      q:           { type: "string" },
      limit:       { type: "integer", minimum: 1, maximum: 200 },
      offset:      { type: "integer", minimum: 0 },
    },
  },
} as const;

// ── Analytics ─────────────────────────────────────────────────────────

export const analyticsKpisQuerySchema = {
  querystring: {
    type: "object",
    additionalProperties: false,
    properties: {
      from: { type: "string", format: "date" },
      to: { type: "string", format: "date" },
    },
  },
} as const;

export const analyticsTrendsQuerySchema = {
  querystring: {
    type: "object",
    additionalProperties: false,
    properties: {
      days: { type: "integer", minimum: 1, maximum: 365 },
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

// ── Customer portal schemas ───────────────────────────────────────────

export const customerLoginSchema = {
  body: {
    type: "object",
    required: ["email", "password"],
    additionalProperties: false,
    properties: {
      email: { type: "string", format: "email" },
      password: { type: "string", minLength: 1 },
    },
  },
} as const;

export const customerChangePasswordSchema = {
  body: {
    type: "object",
    required: ["current_password", "new_password"],
    additionalProperties: false,
    properties: {
      current_password: { type: "string", minLength: 1 },
      new_password: { type: "string", minLength: 8 },
    },
  },
} as const;

export const customerRequestResetSchema = {
  body: {
    type: "object",
    required: ["email"],
    additionalProperties: false,
    properties: {
      email: { type: "string", format: "email" },
    },
  },
} as const;

export const customerResetPasswordSchema = {
  body: {
    type: "object",
    required: ["token", "new_password"],
    additionalProperties: false,
    properties: {
      token: { type: "string", minLength: 1 },
      new_password: { type: "string", minLength: 8 },
    },
  },
} as const;

export const customerCreateTicketSchema = {
  body: {
    type: "object",
    required: ["type", "subject"],
    additionalProperties: false,
    properties: {
      type: { type: "string", enum: ["support", "billing_question", "outage_report"] },
      subject: { type: "string", minLength: 1, maxLength: 200 },
      description: { type: "string", maxLength: 5000 },
      priority: { type: "string", enum: ["low", "normal", "high"] },
    },
  },
} as const;

export const customerAddCommentSchema = {
  body: {
    type: "object",
    required: ["body"],
    additionalProperties: false,
    properties: {
      body: { type: "string", minLength: 1, maxLength: 5000 },
    },
  },
  params: {
    type: "object",
    required: ["id"],
    properties: { id: uuid },
  },
} as const;
