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

// Technician schedule

const scheduleExceptionKind = {
  type: "string",
  enum: ["pto", "sick", "training", "on_call", "extra_shift", "unavailable"],
} as const;

const hhmmPattern = { type: "string", pattern: "^([01]\\d|2[0-3]):[0-5]\\d$" } as const;

export const putWeeklyPatternSchema = {
  body: {
    type: "object",
    required: ["weekly_pattern"],
    additionalProperties: false,
    properties: {
      weekly_pattern: {
        type: "array",
        items: {
          type: "object",
          required: ["weekday", "start_time", "end_time"],
          additionalProperties: false,
          properties: {
            weekday: { type: "integer", minimum: 0, maximum: 6 },
            start_time: hhmmPattern,
            end_time: hhmmPattern,
            effective_from: { type: "string", format: "date" },
            effective_until: { oneOf: [{ type: "string", format: "date" }, { type: "null" }] },
          },
        },
      },
    },
  },
  params: { type: "object", required: ["id"], properties: { id: uuid } },
} as const;

export const createScheduleExceptionSchema = {
  body: {
    type: "object",
    required: ["kind", "starts_at", "ends_at"],
    additionalProperties: false,
    properties: {
      kind: scheduleExceptionKind,
      starts_at: { type: "string", format: "date-time" },
      ends_at: { type: "string", format: "date-time" },
      notes: { type: "string", maxLength: 2000 },
    },
  },
  params: { type: "object", required: ["id"], properties: { id: uuid } },
} as const;

export const patchScheduleExceptionSchema = {
  body: {
    type: "object",
    additionalProperties: false,
    properties: {
      kind: scheduleExceptionKind,
      starts_at: { type: "string", format: "date-time" },
      ends_at: { type: "string", format: "date-time" },
      notes: { oneOf: [{ type: "string", maxLength: 2000 }, { type: "null" }] },
    },
  },
  params: { type: "object", required: ["exId"], properties: { exId: uuid } },
} as const;

// ── Catalog: Products ─────────────────────────────────────────────────

const billingPeriod = {
  type: "string",
  enum: ["monthly", "annual", "one_time"],
} as const;

export const createProductSchema = {
  body: {
    type: "object",
    required: ["name", "price_cents"],
    additionalProperties: false,
    properties: {
      name: { type: "string", minLength: 1, maxLength: 200 },
      description: { type: "string", maxLength: 2000 },
      category_id: uuid,
      sku: { type: "string", maxLength: 100 },
      price_cents: { type: "integer", minimum: 0 },
      billing_period: billingPeriod,
      is_active: { type: "boolean" },
    },
  },
} as const;

export const patchProductSchema = {
  body: {
    type: "object",
    additionalProperties: false,
    properties: {
      name: { type: "string", minLength: 1, maxLength: 200 },
      description: { oneOf: [{ type: "string", maxLength: 2000 }, { type: "null" }] },
      category_id: { oneOf: [uuid, { type: "null" }] },
      sku: { oneOf: [{ type: "string", maxLength: 100 }, { type: "null" }] },
      price_cents: { type: "integer", minimum: 0 },
      billing_period: billingPeriod,
      is_active: { type: "boolean" },
    },
  },
  params: { type: "object", required: ["id"], properties: { id: uuid } },
} as const;

// ── Catalog: Product Categories ───────────────────────────────────────

export const createProductCategorySchema = {
  body: {
    type: "object",
    required: ["name"],
    additionalProperties: false,
    properties: {
      name: { type: "string", minLength: 1, maxLength: 100 },
      parent_id: uuid,
      sort_order: { type: "integer", minimum: 0 },
    },
  },
} as const;

export const patchProductCategorySchema = {
  body: {
    type: "object",
    additionalProperties: false,
    properties: {
      name: { type: "string", minLength: 1, maxLength: 100 },
      parent_id: { oneOf: [uuid, { type: "null" }] },
      sort_order: { type: "integer", minimum: 0 },
    },
  },
  params: { type: "object", required: ["id"], properties: { id: uuid } },
} as const;

// ── Catalog: Bundles ──────────────────────────────────────────────────

export const createBundleSchema = {
  body: {
    type: "object",
    required: ["name"],
    additionalProperties: false,
    properties: {
      name: { type: "string", minLength: 1, maxLength: 200 },
      description: { type: "string", maxLength: 2000 },
      discount_pct: { type: "number", minimum: 0, maximum: 100 },
      is_active: { type: "boolean" },
    },
  },
} as const;

export const patchBundleSchema = {
  body: {
    type: "object",
    additionalProperties: false,
    properties: {
      name: { type: "string", minLength: 1, maxLength: 200 },
      description: { oneOf: [{ type: "string", maxLength: 2000 }, { type: "null" }] },
      discount_pct: { oneOf: [{ type: "number", minimum: 0, maximum: 100 }, { type: "null" }] },
      is_active: { type: "boolean" },
    },
  },
  params: { type: "object", required: ["id"], properties: { id: uuid } },
} as const;

export const addBundleProductSchema = {
  body: {
    type: "object",
    required: ["product_id"],
    additionalProperties: false,
    properties: {
      product_id: uuid,
    },
  },
  params: { type: "object", required: ["id"], properties: { id: uuid } },
} as const;

// ── Catalog: Discounts ────────────────────────────────────────────────

const discountType = {
  type: "string",
  enum: ["percentage", "fixed_cents"],
} as const;

export const createDiscountSchema = {
  body: {
    type: "object",
    required: ["name", "discount_type", "value"],
    additionalProperties: false,
    properties: {
      name: { type: "string", minLength: 1, maxLength: 200 },
      description: { type: "string", maxLength: 2000 },
      discount_type: discountType,
      value: { type: "number", minimum: 0 },
      max_months: { type: "integer", minimum: 1 },
      is_active: { type: "boolean" },
    },
  },
} as const;

export const patchDiscountSchema = {
  body: {
    type: "object",
    additionalProperties: false,
    properties: {
      name: { type: "string", minLength: 1, maxLength: 200 },
      description: { oneOf: [{ type: "string", maxLength: 2000 }, { type: "null" }] },
      discount_type: discountType,
      value: { type: "number", minimum: 0 },
      max_months: { oneOf: [{ type: "integer", minimum: 1 }, { type: "null" }] },
      is_active: { type: "boolean" },
    },
  },
  params: { type: "object", required: ["id"], properties: { id: uuid } },
} as const;

// ── Catalog: Fees ─────────────────────────────────────────────────────

export const createFeeSchema = {
  body: {
    type: "object",
    required: ["name", "fee_type", "amount_cents"],
    additionalProperties: false,
    properties: {
      name: { type: "string", minLength: 1, maxLength: 200 },
      description: { type: "string", maxLength: 2000 },
      fee_type: { type: "string", minLength: 1, maxLength: 50 },
      amount_cents: { type: "integer", minimum: 0 },
      is_taxable: { type: "boolean" },
      is_active: { type: "boolean" },
    },
  },
} as const;

export const patchFeeSchema = {
  body: {
    type: "object",
    additionalProperties: false,
    properties: {
      name: { type: "string", minLength: 1, maxLength: 200 },
      description: { oneOf: [{ type: "string", maxLength: 2000 }, { type: "null" }] },
      fee_type: { type: "string", minLength: 1, maxLength: 50 },
      amount_cents: { type: "integer", minimum: 0 },
      is_taxable: { type: "boolean" },
      is_active: { type: "boolean" },
    },
  },
  params: { type: "object", required: ["id"], properties: { id: uuid } },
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


// ── Incidents ─────────────────────────────────────────────────────────

// Incidents
const childTicketIds = {
  type: "array",
  items: { type: "string", format: "uuid" },
  maxItems: 100,
} as const;

export const createIncidentSchema = {
  body: {
    type: "object",
    required: ["subject"],
    additionalProperties: false,
    properties: {
      subject: { type: "string", minLength: 1, maxLength: 200 },
      description: { type: "string", maxLength: 5000 },
      priority: ticketPriority,
      source: ticketSource,
      assigned_queue: { type: "string", maxLength: 50 },
      assigned_to: uuid,
      child_ticket_ids: childTicketIds,
    },
  },
} as const;

export const linkChildSchema = {
  body: {
    type: "object",
    required: ["child_ticket_id"],
    additionalProperties: false,
    properties: {
      child_ticket_id: uuid,
    },
  },
  params: { type: "object", required: ["id"], properties: { id: uuid } },
} as const;

export const promoteToIncidentSchema = {
  body: {
    type: "object",
    additionalProperties: false,
    properties: {
      child_ticket_ids: childTicketIds,
    },
  },
  params: { type: "object", required: ["id"], properties: { id: uuid } },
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

// ── Operator Users ─────────────────────────────────────────────────────

const userRole = {
  type: "string",
  enum: ["admin", "operator", "read_only"],
} as const;

export const createUserSchema = {
  body: {
    type: "object",
    required: ["email", "role"],
    additionalProperties: false,
    properties: {
      email: { type: "string", format: "email" },
      password: { type: "string", minLength: 12 },
      display_name: { type: "string", maxLength: 200 },
      role: userRole,
    },
  },
} as const;

export const patchUserSchema = {
  body: {
    type: "object",
    additionalProperties: false,
    properties: {
      email: { type: "string", format: "email" },
      display_name: { oneOf: [{ type: "string", maxLength: 200 }, { type: "null" }] },
      role: userRole,
    },
  },
  params: { type: "object", required: ["id"], properties: { id: uuid } },
} as const;

// ── Org Settings ──────────────────────────────────────────────────────

// Validate IANA tz format: Region/City or Region/Area/City, no whitespace.
const ianaTimezone = {
  type: "string",
  pattern: "^[A-Za-z_]+(/[A-Za-z0-9_+-]+){1,2}$",
} as const;

// ISO 4217 currency: exactly 3 uppercase letters.
const currencyCode = {
  type: "string",
  pattern: "^[A-Z]{3}$",
} as const;

// HH:MM time value.
const hhmm = { type: "string", pattern: "^([01]\\d|2[0-3]):[0-5]\\d$" } as const;

const businessHoursDay = {
  oneOf: [
    { type: "array", items: hhmm, minItems: 2, maxItems: 2 },
    { type: "null" },
  ],
} as const;

export const patchSettingsSchema = {
  body: {
    type: "object",
    additionalProperties: false,
    properties: {
      org_name:             { type: "string", minLength: 1, maxLength: 200 },
      bills_from_name:      { oneOf: [{ type: "string", maxLength: 200 }, { type: "null" }] },
      bills_from_email:     { oneOf: [{ type: "string", format: "email" }, { type: "null" }] },
      bills_from_phone:     { oneOf: [{ type: "string", maxLength: 50 }, { type: "null" }] },
      support_email:        { oneOf: [{ type: "string", format: "email" }, { type: "null" }] },
      support_phone:        { oneOf: [{ type: "string", maxLength: 50 }, { type: "null" }] },
      mailing_address:      { oneOf: [{ type: "string", maxLength: 500 }, { type: "null" }] },
      default_ticket_queue: { oneOf: [{ type: "string", maxLength: 50 }, { type: "null" }] },
      business_hours: {
        type: "object",
        additionalProperties: false,
        properties: {
          mon: businessHoursDay,
          tue: businessHoursDay,
          wed: businessHoursDay,
          thu: businessHoursDay,
          fri: businessHoursDay,
          sat: businessHoursDay,
          sun: businessHoursDay,
        },
      },
      time_zone:            ianaTimezone,
      currency:             currencyCode,
      invoice_terms_days:   { type: "integer", minimum: 0, maximum: 365 },
      invoice_footer_text:  { oneOf: [{ type: "string", maxLength: 2000 }, { type: "null" }] },
    },
  },
} as const;

// ── Reports ───────────────────────────────────────────────────────────

const dateParam = { type: "string", format: "date" } as const;

export const MAX_REPORT_YEARS = 5;

export const reportMonthlyPnlQuerySchema = {
  querystring: {
    type: "object",
    required: ["year", "month"],
    additionalProperties: false,
    properties: {
      year: { type: "integer", minimum: 2000, maximum: 2100 },
      month: { type: "integer", minimum: 1, maximum: 12 },
    },
  },
} as const;

export const reportArAgingQuerySchema = {
  querystring: {
    type: "object",
    required: ["as_of"],
    additionalProperties: false,
    properties: {
      as_of: dateParam,
    },
  },
} as const;

export const reportDateWindowQuerySchema = {
  querystring: {
    type: "object",
    required: ["from", "to"],
    additionalProperties: false,
    properties: {
      from: dateParam,
      to: dateParam,
    },
  },
} as const;


// ── Coverage Areas ─────────────────────────────────────────────────────

// Each ring is [[lng, lat], ...] with a closing point. Bound coords to
// valid WGS84 ranges so PostGIS never sees lng=200 / lat=95 etc.
const polygonRing = {
  type: "array",
  minItems: 4,
  items: {
    type: "array",
    minItems: 2,
    maxItems: 2,
    items: [
      { type: "number", minimum: -180, maximum: 180 },
      { type: "number", minimum: -90,  maximum: 90  },
    ],
  },
} as const;

export const createCoverageAreaSchema = {
  body: {
    type: "object",
    required: ["name", "slug", "polygon"],
    additionalProperties: false,
    properties: {
      name:    { type: "string", minLength: 1, maxLength: 200 },
      slug:    { type: "string", minLength: 1, maxLength: 100, pattern: "^[a-z0-9-]+$" },
      polygon: {
        type: "object",
        required: ["type", "coordinates"],
        additionalProperties: false,
        properties: {
          type: { type: "string", const: "Polygon" },
          coordinates: {
            type: "array",
            minItems: 1,
            maxItems: 1,
            items: polygonRing,
          },
        },
      },
      notes:     { type: "string", maxLength: 2000 },
      is_active: { type: "boolean" },
    },
  },
} as const;

export const patchCoverageAreaSchema = {
  body: {
    type: "object",
    additionalProperties: false,
    properties: {
      name:      { type: "string", minLength: 1, maxLength: 200 },
      slug:      { type: "string", minLength: 1, maxLength: 100, pattern: "^[a-z0-9-]+$" },
      is_active: { type: "boolean" },
      notes:     { oneOf: [{ type: "string", maxLength: 2000 }, { type: "null" }] },
      polygon: {
        type: "object",
        required: ["type", "coordinates"],
        additionalProperties: false,
        properties: {
          type: { type: "string", const: "Polygon" },
          coordinates: {
            type: "array",
            minItems: 1,
            maxItems: 1,
            items: polygonRing,
          },
        },
      },
    },
  },
  params: { type: "object", required: ["id"], properties: { id: uuid } },
} as const;

export const linkProductToCoverageAreaSchema = {
  body: {
    type: "object",
    required: ["product_id"],
    additionalProperties: false,
    properties: {
      product_id:            uuid,
      override_price_cents:  { type: "integer", minimum: 0 },
    },
  },
  params: { type: "object", required: ["id"], properties: { id: uuid } },
} as const;

export const coverageCheckQuerySchema = {
  querystring: {
    type: "object",
    required: ["lat", "lng"],
    additionalProperties: false,
    properties: {
      lat: { type: "number", minimum: -90,  maximum: 90 },
      lng: { type: "number", minimum: -180, maximum: 180 },
    },
  },
} as const;

// ── Communications ────────────────────────────────────────────────────

const channelV2 = {
  type: "string",
  enum: ["email", "sms", "webhook"],
} as const;

export const createCommunicationTemplateSchema = {
  body: {
    type: "object",
    required: ["key", "channel", "body"],
    additionalProperties: false,
    properties: {
      key:         { type: "string", minLength: 1, maxLength: 100, pattern: "^[a-z0-9._-]+$" },
      channel:     channelV2,
      subject:     { oneOf: [{ type: "string", maxLength: 500 }, { type: "null" }] },
      body:        { type: "string", minLength: 1 },
      from_name:   { oneOf: [{ type: "string", maxLength: 200 }, { type: "null" }] },
      from_email:  { oneOf: [{ type: "string", format: "email" }, { type: "null" }] },
      is_active:   { type: "boolean" },
      description: { oneOf: [{ type: "string", maxLength: 500 }, { type: "null" }] },
    },
  },
} as const;

export const patchCommunicationTemplateSchema = {
  body: {
    type: "object",
    additionalProperties: false,
    properties: {
      subject:     { oneOf: [{ type: "string", maxLength: 500 }, { type: "null" }] },
      body:        { type: "string", minLength: 1 },
      from_name:   { oneOf: [{ type: "string", maxLength: 200 }, { type: "null" }] },
      from_email:  { oneOf: [{ type: "string", format: "email" }, { type: "null" }] },
      is_active:   { type: "boolean" },
      description: { oneOf: [{ type: "string", maxLength: 500 }, { type: "null" }] },
    },
  },
  params: { type: "object", required: ["id"], properties: { id: uuid } },
} as const;

export const communicationTemplateListQuerySchema = {
  querystring: {
    type: "object",
    additionalProperties: false,
    properties: {
      channel: channelV2,
      active:  { type: "string", enum: ["true", "false"] },
    },
  },
} as const;

export const communicationSendListQuerySchema = {
  querystring: {
    type: "object",
    additionalProperties: false,
    properties: {
      account_id:   { type: "string" },
      template_key: { type: "string" },
      channel:      channelV2,
      status:       { type: "string" },
      from:         { type: "string", format: "date-time" },
      to:           { type: "string", format: "date-time" },
      limit:        { type: "integer", minimum: 1, maximum: 200 },
      offset:       { type: "integer", minimum: 0 },
    },
  },
} as const;

export const communicationPreviewSchema = {
  body: {
    type: "object",
    required: ["template_key", "context"],
    additionalProperties: false,
    properties: {
      template_key: { type: "string", minLength: 1 },
      context:      { type: "object", additionalProperties: { type: "string" } },
      to:           { type: "string" },
    },
  },
} as const;

export const communicationSendSchema = {
  body: {
    type: "object",
    required: ["template_key", "context", "to"],
    additionalProperties: false,
    properties: {
      template_key: { type: "string", minLength: 1 },
      context:      { type: "object", additionalProperties: { type: "string" } },
      to:           { type: "string", minLength: 1 },
      account_id:   uuid,
    },
  },
} as const;


const webhookUrl = {
  type: "string",
  format: "uri",
  pattern: "^https?://",
  maxLength: 500,
} as const;

export const createApiKeySchema = {
  body: {
    type: "object",
    required: ["name", "scopes"],
    additionalProperties: false,
    properties: {
      name: { type: "string", minLength: 1, maxLength: 200 },
      scopes: {
        type: "array",
        items: { type: "string" },
        minItems: 1,
      },
      expires_at: { type: "string", format: "date-time" },
      notes: { type: "string", maxLength: 2000 },
    },
  },
} as const;
export const createWebhookSubscriptionSchema = {
  body: {
    type: "object",
    required: ["name", "url", "event_types"],
    additionalProperties: false,
    properties: {
      name: { type: "string", minLength: 1, maxLength: 200 },
      url: webhookUrl,
      event_types: {
        type: "array",
        items: { type: "string" },
        minItems: 1,
      },
      description: { type: "string", maxLength: 2000 },
    },
  },
} as const;
export const patchWebhookSubscriptionSchema = {
  body: {
    type: "object",
    additionalProperties: false,
    properties: {
      name: { type: "string", minLength: 1, maxLength: 200 },
      url: webhookUrl,
      event_types: {
        type: "array",
        items: { type: "string" },
        minItems: 1,
      },
      is_active: { type: "boolean" },
      description: { oneOf: [{ type: "string", maxLength: 2000 }, { type: "null" }] },
    },
  },
  params: { type: "object", required: ["id"], properties: { id: uuid } },
} as const;
