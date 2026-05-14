// Hand-typed API response shapes for the Conduit admin UI.
//
// These mirror what the API actually returns -- when we eventually wire
// up code generation from a backend schema (OpenAPI / JSON Schema), this
// file goes away. For now, keep these in sync with api/src/routes/*.ts
// manually.

export type Role = "admin" | "operator" | "read_only";

export interface ListResponse<T> {
  data: T[];
  count: number;
}

export interface ItemResponse<T> {
  data: T;
}

// Domain types
export interface Account {
  id: string;
  account_number: string;
  status:
    | "lead"
    | "pending_loa"
    | "pending_lop"
    | "pending_customer"
    | "pending_install"
    | "pending"
    | "active"
    | "suspended"
    | "cancelled";
  account_type: "residential" | "small_business" | "enterprise";
  billing_day: number | null;
  stripe_customer_id: string | null;
  activated_at: string | null;
  created_at: string;
  updated_at: string;
}

// Workflow run shapes -- billing_run, dunning_run, provisioning_run share
// most fields. Discriminated by `kind` in the UI layer.
export interface BillingRun {
  id: string;
  run_date: string;
  billing_day: number;
  workflow_id: string | null;
  accounts_billed: number;
  invoices_created: number;
  total_charged_cents: number;
  charges_succeeded: number;
  charges_failed: number;
  status: "running" | "completed" | "failed";
  error_message: string | null;
  started_at: string;
  completed_at: string | null;
}

export interface DunningRun {
  id: string;
  invoice_id: string;
  account_id: string;
  workflow_id: string;
  current_stage:
    | "started"
    | "reminder_sent"
    | "notice_sent"
    | "service_suspended"
    | "account_cancelled";
  status: "running" | "completed";
  resolution: "paid" | "abandoned" | "cancelled" | null;
  started_at: string;
  resolved_at: string | null;
}

export interface ProvisioningRun {
  id: string;
  account_id: string;
  workflow_id: string;
  current_stage:
    | "created"
    | "awaiting_calix"
    | "calix_active"
    | "welcomed"
    | "active";
  calix_job_id: string | null;
  status: "running" | "completed";
  resolution: "activated" | "expired" | "cancelled" | null;
  started_at: string;
  resolved_at: string | null;
}

// Order intake -- POST /accounts/order request body.
export interface OrderInput {
  account_number: string;
  first_name: string;
  last_name: string;
  email?: string;
  phone?: string;
  address_line1: string;
  city: string;
  state: string;
  zip: string;
  country?: string;
  billing_day?: number;
  account_type?: "residential" | "small_business" | "enterprise";
  stripe_customer_id?: string;
}

export interface OrderResponse {
  workflow_id: string;
  run_id?: string;
  account_number: string;
  status: "started" | "already_running";
}

// Account detail response -- account + embedded contacts + subscriptions.
export interface AccountContactSummary {
  id: string;
  first_name: string;
  last_name: string;
  email: string | null;
  is_primary: boolean | null;
}

export interface AccountSubscriptionSummary {
  id: string;
  product_id: string;
  status: "pending" | "active" | "suspended" | "cancelled";
  started_at: string | null;
}

export interface AccountDetail extends Account {
  contacts: AccountContactSummary[] | null;
  subscriptions: AccountSubscriptionSummary[] | null;
}

// Invoices
export interface Invoice {
  id: string;
  account_id: string;
  invoice_number: string;
  status: "draft" | "issued" | "paid" | "partial" | "overdue" | "void" | "written_off";
  period_start: string;
  period_end: string;
  due_date: string;
  subtotal_cents: number;
  tax_cents: number;
  total_cents: number;
  balance_cents: number;
  paid_at: string | null;
  created_at: string;
}

// Activity log entries
export interface ActivityEvent {
  id: string;
  actor: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  details: Record<string, unknown> | null;
  created_at: string;
}

// Account credits (operator-issued + proration-issued)
export interface AccountCredit {
  id: string;
  account_id: string;
  amount_cents: number;
  reason: string;
  description: string | null;
  status: "pending" | "applied" | "void";
  applied_to_invoice_id: string | null;
  applied_at: string | null;
  source_subscription_id: string | null;
  created_at: string;
}

// Payment methods (Stripe-side, returned by GET /accounts/:id/payment-methods)
export interface PaymentMethod {
  id: string;
  brand: string | undefined;
  last4: string | undefined;
  exp_month: number | undefined;
  exp_year: number | undefined;
}

// Subscriptions returned by GET /subscriptions?account_id=
export interface SubscriptionListItem {
  id: string;
  account_id: string;
  product_id: string;
  product_name: string;
  price_cents: number;
  quantity: number;
  status: "pending" | "active" | "suspended" | "cancelled";
  override_price_cents: number | null;
  started_at: string | null;
  cancelled_at: string | null;
}
