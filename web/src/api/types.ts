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

// Tickets
export type TicketType =
  | "support"
  | "billing_dispute"
  | "outage"
  | "install_request"
  | "equipment_swap"
  | "cancellation_request"
  | "change_request"
  | "internal";

export type TicketStatus =
  | "new"
  | "assigned"
  | "in_progress"
  | "pending_customer"
  | "resolved"
  | "closed"
  | "reopened";

export type TicketPriority = "low" | "normal" | "high" | "urgent";

export type TicketSource =
  | "phone"
  | "email"
  | "web"
  | "sms"
  | "walk_in"
  | "internal"
  | "workflow";

export interface Ticket {
  id: string;
  ticket_number: string;
  account_id: string | null;
  service_location_id: string | null;
  linked_invoice_id: string | null;
  linked_subscription_id: string | null;
  parent_ticket_id: string | null;
  type: TicketType;
  status: TicketStatus;
  priority: TicketPriority;
  source: TicketSource;
  subject: string;
  description: string | null;
  assigned_queue: string | null;
  assigned_to: string | null;
  sla_response_due: string;
  sla_resolution_due: string;
  opened_by: string;
  opened_at: string;
  first_response_at: string | null;
  resolved_at: string | null;
  closed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface TicketComment {
  id: string;
  author: string;
  body: string;
  is_customer_visible: boolean;
  created_at: string;
}

export interface TicketParentSummary {
  id: string;
  ticket_number: string;
  subject: string;
  status: TicketStatus;
}

export interface TicketDetail extends Ticket {
  comments: TicketComment[];
  parent: TicketParentSummary | null;
  children_count: number;
}

export interface TicketCreateInput {
  type: TicketType;
  source: TicketSource;
  subject: string;
  description?: string;
  priority?: TicketPriority;
  account_id?: string;
  assigned_queue?: string;
  assigned_to?: string;
}

// Technicians
export type TechnicianStatus = "active" | "on_leave" | "inactive";

export interface Technician {
  id: string;
  employee_number: string;
  first_name: string;
  last_name: string;
  email: string | null;
  phone: string | null;
  status: TechnicianStatus;
  skills: string[];
  home_service_location_id: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface TechnicianDetail extends Technician {
  assignments: DispatchAssignment[];
}

export interface TechnicianCreateInput {
  employee_number: string;
  first_name: string;
  last_name: string;
  email?: string;
  phone?: string;
  status?: TechnicianStatus;
  skills?: string[];
  notes?: string;
}

// Dispatch
export type DispatchStatus =
  | "scheduled"
  | "en_route"
  | "on_site"
  | "completed"
  | "cancelled"
  | "no_show";

export interface DispatchAssignment {
  id: string;
  ticket_id: string;
  technician_id: string;
  scheduled_start: string;
  scheduled_end: string;
  status: DispatchStatus;
  en_route_at: string | null;
  arrived_at: string | null;
  completed_at: string | null;
  notes: string | null;
  assigned_by: string;
  created_at: string;
  updated_at: string;
}

export interface DispatchDetail extends DispatchAssignment {
  ticket_subject: string;
  ticket_priority: string;
  first_name: string;
  last_name: string;
  employee_number: string;
}

export interface DispatchCreateInput {
  technician_id: string;
  scheduled_start: string;
  scheduled_end: string;
  notes?: string;
}

// Technician scheduling

export type ScheduleExceptionKind =
  | "pto"
  | "sick"
  | "training"
  | "on_call"
  | "extra_shift"
  | "unavailable";

export interface WeeklySlot {
  id: string;
  technician_id: string;
  weekday: number;
  start_time: string;
  end_time: string;
  effective_from: string;
  effective_until: string | null;
}

export interface ScheduleException {
  id: string;
  technician_id: string;
  kind: ScheduleExceptionKind;
  starts_at: string;
  ends_at: string;
  notes: string | null;
  created_by: string;
  created_at: string;
}

export interface TechnicianSchedule {
  weekly_pattern: WeeklySlot[];
  exceptions: ScheduleException[];
}

export interface AvailableTechnician {
  technician_id: string;
  name: string;
  available: boolean;
  reason: string | null;
  skills: string[];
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

// ── Catalog ──────────────────────────────────────────────────────────

export type BillingPeriod = "monthly" | "annual" | "one_time";
export type DiscountKind = "percentage" | "fixed_cents";

export interface ProductCategory {
  id: string;
  name: string;
  parent_id: string | null;
  sort_order: number;
  created_at: string;
}

export interface Product {
  id: string;
  category_id: string | null;
  category_name: string | null;
  name: string;
  description: string | null;
  sku: string | null;
  price_cents: number;
  price_currency: string;
  billing_period: BillingPeriod;
  is_active: boolean;
  available_from: string | null;
  available_until: string | null;
  created_at: string;
  updated_at: string;
}

export interface BundleProduct {
  bundle_id: string;
  product_id: string;
  product_name: string;
  price_cents: number;
  billing_period: BillingPeriod;
}

export interface Bundle {
  id: string;
  name: string;
  description: string | null;
  discount_pct: number | null;
  is_active: boolean;
  product_count?: number;
  products?: BundleProduct[];
  created_at: string;
  updated_at: string;
}

export interface Discount {
  id: string;
  name: string;
  description: string | null;
  discount_type: DiscountKind;
  value: number;
  max_months: number | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface Fee {
  id: string;
  name: string;
  description: string | null;
  fee_type: string;
  amount_cents: number;
  is_taxable: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface ProductCreateInput {
  name: string;
  description?: string;
  category_id?: string;
  sku?: string;
  price_cents: number;
  billing_period?: BillingPeriod;
  is_active?: boolean;
}

export interface BundleCreateInput {
  name: string;
  description?: string;
  discount_pct?: number;
  is_active?: boolean;
}

export interface DiscountCreateInput {
  name: string;
  description?: string;
  discount_type: DiscountKind;
  value: number;
  max_months?: number;
  is_active?: boolean;
}

export interface FeeCreateInput {
  name: string;
  description?: string;
  fee_type: string;
  amount_cents: number;
  is_taxable?: boolean;
  is_active?: boolean;
}

// ── Analytics ────────────────────────────────────────────────────────

export interface MrrTrendPoint {
  date: string;
  mrr_cents: number;
}

export interface TicketVolumePoint {
  date: string;
  opened: number;
  resolved: number;
}

export interface OpenTicketsByPriority {
  urgent: number;
  high: number;
  normal: number;
  low: number;
}

export interface KpiSnapshot {
  mrr: number;
  active_customers: number;
  arpu: number;
  churn_rate: number;
  sla_hit_rate: number;
  dunning_conversion: number;
  days_to_activate: number;
  dispatch_completion_rate: number;
  open_tickets_by_priority: OpenTicketsByPriority;
}

export interface TrendsResponse {
  mrr_trend: MrrTrendPoint[];
  ticket_volume_trend: TicketVolumePoint[];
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

// ── Audit log types ────────────────────────────────────────────────

export interface AuditRow {
  id: string;
  account_id: string | null;
  actor: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  details: Record<string, unknown>;
  created_at: string;
}

export interface AuditFilters {
  account_id?: string;
  actor?: string;
  action?: string;
  entity_type?: string;
  entity_id?: string;
  from?: string;
  to?: string;
  q?: string;
  limit?: number;
  offset?: number;
}

export interface AuditListResponse {
  data: AuditRow[];
  count: number;
  has_more: boolean;
}

// ── Incidents ────────────────────────────────────────────────────────
// Incidents
export interface Incident extends Ticket {
  child_count: number;
  affected_account_count: number;
}

export interface IncidentChild {
  id: string;
  ticket_number: string;
  status: TicketStatus;
  priority: TicketPriority;
  subject: string;
  account_id: string | null;
  account_number: string | null;
  opened_at: string;
}

export interface IncidentDetail extends Ticket {
  children: IncidentChild[];
  comments: TicketComment[];
}

export interface IncidentCreateInput {
  subject: string;
  description?: string;
  priority?: TicketPriority;
  source?: TicketSource;
  assigned_queue?: string;
  assigned_to?: string;
  child_ticket_ids?: string[];
}

export interface LinkChildInput {
  child_ticket_id: string;
}

export interface ChildLinkResult {
  child_ticket_id: string;
  ok: boolean;
  error?: string;
}

export interface IncidentCreateResponse {
  data: Incident;
  child_results: ChildLinkResult[];
}

// ── Operator Users ────────────────────────────────────────────────────

export interface User {
  id: string;
  email: string;
  display_name: string | null;
  role: Role;
  status: "active" | "disabled";
  last_login_at: string | null;
  created_at: string;
}

export interface UserCreateInput {
  email: string;
  password?: string;
  display_name?: string;
  role: Role;
}

export interface UserCreateResponse {
  data: User;
  temp_password?: string;
}

export interface UserPatchInput {
  email?: string;
  display_name?: string | null;
  role?: Role;
}

// ── Org Settings ──────────────────────────────────────────────────────

export type BusinessHoursDay = [string, string] | null;

export interface BusinessHours {
  mon?: BusinessHoursDay;
  tue?: BusinessHoursDay;
  wed?: BusinessHoursDay;
  thu?: BusinessHoursDay;
  fri?: BusinessHoursDay;
  sat?: BusinessHoursDay;
  sun?: BusinessHoursDay;
}

export interface OrgSettings {
  id: number;
  org_name: string;
  bills_from_name: string | null;
  bills_from_email: string | null;
  bills_from_phone: string | null;
  support_email: string | null;
  support_phone: string | null;
  mailing_address: string | null;
  default_ticket_queue: string | null;
  business_hours: BusinessHours;
  time_zone: string;
  currency: string;
  invoice_terms_days: number;
  invoice_footer_text: string | null;
  created_at: string;
  updated_at: string;
}

export type OrgSettingsPatchInput = Partial<
  Pick<
    OrgSettings,
    | "org_name"
    | "bills_from_name"
    | "bills_from_email"
    | "bills_from_phone"
    | "support_email"
    | "support_phone"
    | "mailing_address"
    | "default_ticket_queue"
    | "business_hours"
    | "time_zone"
    | "currency"
    | "invoice_terms_days"
    | "invoice_footer_text"
  >
>;

// ── Reports ──────────────────────────────────────────────────────────

export interface ReportSummary {
  name: string;
  description: string;
  parameters: string[];
}

export interface ReportResult<R = Record<string, unknown>> {
  metadata: Record<string, unknown>;
  rows: R[];
  summary?: Record<string, unknown>;
}

// ── Reports ──────────────────────────────────────────────────────────

export interface ReportSummary {
  name: string;
  description: string;
  parameters: string[];
}

export interface ReportResult<R = Record<string, unknown>> {
  metadata: Record<string, unknown>;
  rows: R[];
  summary?: Record<string, unknown>;
}

// ── Coverage Areas ────────────────────────────────────────────────────

export interface GeoJsonPolygon {
  type: "Polygon";
  coordinates: number[][][];
}

export interface CoverageArea {
  id: string;
  name: string;
  slug: string;
  is_active: boolean;
  notes: string | null;
  product_count: number;
  area_sqm: number | null;
  created_at: string;
  updated_at: string;
}

export interface CoverageAreaProduct {
  id: string;
  name: string;
  price_cents: number;
  billing_period: BillingPeriod;
  override_price_cents: number | null;
}

export interface CoverageAreaDetail extends CoverageArea {
  products: CoverageAreaProduct[];
}

export interface CoverageAreaCreateInput {
  name: string;
  slug: string;
  polygon: GeoJsonPolygon;
  notes?: string;
  is_active?: boolean;
}

export interface CoverageAreaPatchInput {
  name?: string;
  slug?: string;
  is_active?: boolean;
  notes?: string | null;
  polygon?: GeoJsonPolygon;
}

export interface CoverageCheckResponse {
  in_coverage: boolean;
  area_ids: string[];
  available_product_ids: string[];
}

// ── Communications ────────────────────────────────────────────────────

export type CommunicationChannelV2 = "email" | "sms" | "webhook";

export interface CommunicationTemplate {
  id: string;
  key: string;
  channel: CommunicationChannelV2;
  subject: string | null;
  body: string;
  from_name: string | null;
  from_email: string | null;
  is_active: boolean;
  description: string | null;
  created_at: string;
  updated_at: string;
}

export interface CommunicationTemplateCreateInput {
  key: string;
  channel: CommunicationChannelV2;
  subject?: string | null;
  body: string;
  from_name?: string | null;
  from_email?: string | null;
  is_active?: boolean;
  description?: string | null;
}

export interface CommunicationTemplatePatchInput {
  subject?: string | null;
  body?: string;
  from_name?: string | null;
  from_email?: string | null;
  is_active?: boolean;
  description?: string | null;
}

export interface CommunicationSend {
  id: string;
  account_id: string | null;
  template_id: string | null;
  template_key: string | null;
  channel: CommunicationChannelV2;
  to_address: string;
  subject: string | null;
  rendered_body: string;
  status: "pending" | "sent" | "failed" | "simulated";
  transport: string;
  provider_message_id: string | null;
  error_message: string | null;
  context_json: Record<string, string> | null;
  triggered_by: string;
  triggered_at: string;
  delivered_at: string | null;
}

export interface CommunicationPreview {
  subject: string | null;
  body: string;
}

export interface CommunicationSendFilters {
  account_id?: string;
  template_key?: string;
  channel?: CommunicationChannelV2;
  status?: string;
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}

// ── Integrations ──────────────────────────────────────────────────────

export type ApiKeyScope =
  | "tickets:read"
  | "accounts:read"
  | "dispatch:read"
  | string; // allow any future scope

export type IntegrationEventType =
  | "ticket.created"
  | "ticket.transitioned"
  | "dispatch.scheduled"
  | "dispatch.completed"
  | "invoice.paid"
  | "account.created"
  | "*";

export interface ApiKey {
  id: string;
  name: string;
  prefix: string;
  scopes: ApiKeyScope[];
  created_by: string;
  expires_at: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface ApiKeyCreateInput {
  name: string;
  scopes: ApiKeyScope[];
  expires_at?: string;
  notes?: string;
}

export interface ApiKeyCreateResponse {
  data: ApiKey;
  plaintext_token: string;
}

export interface WebhookSubscription {
  id: string;
  name: string;
  url: string;
  event_types: IntegrationEventType[];
  is_active: boolean;
  description: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface WebhookSubscriptionCreateInput {
  name: string;
  url: string;
  event_types: IntegrationEventType[];
  description?: string;
}

export interface WebhookSubscriptionCreateResponse {
  data: WebhookSubscription;
  signing_secret: string;
}

export interface WebhookSubscriptionPatchInput {
  name?: string;
  url?: string;
  event_types?: IntegrationEventType[];
  is_active?: boolean;
  description?: string | null;
}

export type WebhookDeliveryStatus = "pending" | "success" | "failed";

export interface WebhookDelivery {
  id: string;
  subscription_id: string;
  event_type: string;
  event_id: string | null;
  payload: Record<string, unknown>;
  status: WebhookDeliveryStatus;
  http_status: number | null;
  response_body: string | null;
  attempt: number;
  error_message: string | null;
  triggered_at: string;
  delivered_at: string | null;
}

// ── Knowledge Base ────────────────────────────────────────────────────

export interface KbTag {
  id?: string;
  slug: string;
  name: string;
  article_count?: number;
}

export interface KbArticleTagRef {
  slug: string;
  name: string;
}

export interface KbArticle {
  id: string;
  slug: string;
  title: string;
  summary: string | null;
  body: string;
  is_published: boolean;
  author: string | null;
  view_count: number;
  created_at: string;
  updated_at: string;
  tags: KbArticleTagRef[];
}

export interface KbArticleCreateInput {
  title: string;
  slug?: string;
  summary?: string;
  body: string;
  is_published?: boolean;
  tag_slugs?: string[];
}

export interface KbArticlePatchInput {
  title?: string;
  slug?: string;
  summary?: string;
  body?: string;
  is_published?: boolean;
}

export interface KbSearchHit {
  slug: string;
  title: string;
  summary: string | null;
  rank: number;
  tags: KbArticleTagRef[];
}
