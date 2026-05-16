// React Query hooks for Conduit API endpoints.
//
// Pattern: one hook per resource list / detail / mutation. Each owns its
// query key. Invalidate by key after a mutation that changes the
// underlying resource (e.g. a new order invalidates the workflow runs).

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";

import { api } from "./client";
import type {
  Account,
  AccountCredit,
  AccountDetail,
  ActivityEvent,
  AvailableTechnician,
  BillingRun,
  DispatchAssignment,
  DispatchCreateInput,
  DispatchDetail,
  DispatchStatus,
  DunningRun,
  Invoice,
  ItemResponse,
  ListResponse,
  OrderInput,
  OrderResponse,
  PaymentMethod,
  ProvisioningRun,
  ScheduleException,
  ScheduleExceptionKind,
  SubscriptionListItem,
  Technician,
  TechnicianCreateInput,
  TechnicianDetail,
  TechnicianSchedule,
  Ticket,
  TicketCreateInput,
  TicketDetail,
  TicketStatus,
  WeeklySlot,
  Bundle,
  BundleCreateInput,
  BundleProduct,
  Discount,
  DiscountCreateInput,
  Fee,
  FeeCreateInput,
  Product,
  ProductCategory,
  ProductCreateInput,
  KpiSnapshot,
  TrendsResponse,
  AuditFilters,
  AuditListResponse,
  Incident,
  IncidentDetail,
  ChildLinkResult,
  IncidentCreateInput,
  User,
  UserCreateInput,
  UserCreateResponse,
  UserPatchInput,
  OrgSettings,
  OrgSettingsPatchInput,
  ReportSummary,
  ReportResult,
  CoverageArea,
  CoverageAreaDetail,
  CoverageAreaCreateInput,
  CoverageAreaPatchInput,
  CoverageCheckResponse,
  ApiKey,
  ApiKeyCreateInput,
  ApiKeyCreateResponse,
  WebhookSubscription,
  WebhookSubscriptionCreateInput,
  WebhookSubscriptionCreateResponse,
  WebhookSubscriptionPatchInput,
  WebhookDelivery,
} from "./types";

type AccountActionResponse = ItemResponse<Account>;
type InvoiceMarkPaidBody = {
  method?: "check" | "cash" | "ach" | "wire" | "manual";
  reference?: string;
};
type RefundBody = { amount_cents?: number; reason?: string };
type IssueCreditBody = {
  amount_cents: number;
  reason?: string;
  description?: string;
};

// ── Accounts ───────────────────────────────────────────────────────────

export function useAccounts(params: { limit?: number; offset?: number } = {}) {
  const limit = params.limit ?? 50;
  const offset = params.offset ?? 0;
  return useQuery({
    queryKey: ["accounts", { limit, offset }],
    queryFn: () =>
      api.get<ListResponse<Account>>(
        `/accounts?limit=${limit}&offset=${offset}`,
      ),
  });
}

export function useAccount(id: string | undefined) {
  return useQuery({
    queryKey: ["accounts", id],
    queryFn: () => api.get<ItemResponse<AccountDetail>>(`/accounts/${id}`),
    enabled: !!id,
  });
}

export function useAccountInvoices(accountId: string | undefined) {
  return useQuery({
    queryKey: ["invoices", "by-account", accountId],
    queryFn: () =>
      api.get<ListResponse<Invoice>>(
        `/invoices?account_id=${accountId}&limit=50`,
      ),
    enabled: !!accountId,
  });
}

export function useAccountSubscriptions(accountId: string | undefined) {
  return useQuery({
    queryKey: ["subscriptions", "by-account", accountId],
    queryFn: () =>
      api.get<ListResponse<SubscriptionListItem>>(
        `/subscriptions?account_id=${accountId}&limit=50`,
      ),
    enabled: !!accountId,
  });
}

export function useAccountDunning(accountId: string | undefined) {
  return useQuery({
    queryKey: ["dunning", "by-account", accountId],
    queryFn: () =>
      api.get<ListResponse<DunningRun>>(`/dunning/accounts/${accountId}/runs`),
    enabled: !!accountId,
  });
}

export function useAccountActivity(accountId: string | undefined) {
  return useQuery({
    queryKey: ["activity", "by-account", accountId],
    queryFn: () =>
      api.get<ListResponse<ActivityEvent>>(
        `/accounts/${accountId}/activity?limit=100`,
      ),
    enabled: !!accountId,
  });
}

export function useAccountProvisioning(accountId: string | undefined) {
  return useQuery({
    queryKey: ["provisioning", "by-account", accountId],
    queryFn: () =>
      api.get<ListResponse<ProvisioningRun>>(
        `/provisioning/accounts/${accountId}/runs`,
      ),
    enabled: !!accountId,
  });
}

// ── Account lifecycle mutations ────────────────────────────────────────

function makeAccountActionHook(action: "suspend" | "reactivate" | "cancel") {
  return function useAccountAction() {
    const qc = useQueryClient();
    return useMutation({
      mutationFn: ({
        id,
        reason,
      }: {
        id: string;
        reason?: string;
      }) =>
        api.post<AccountActionResponse>(
          `/accounts/${id}/${action}`,
          reason ? { reason } : {},
        ),
      onSuccess: (_, vars) => {
        qc.invalidateQueries({ queryKey: ["accounts"] });
        qc.invalidateQueries({ queryKey: ["accounts", vars.id] });
        qc.invalidateQueries({
          queryKey: ["subscriptions", "by-account", vars.id],
        });
      },
    });
  };
}

export const useSuspendAccount = makeAccountActionHook("suspend");
export const useReactivateAccount = makeAccountActionHook("reactivate");
export const useCancelAccount = makeAccountActionHook("cancel");

// ── Invoice mark-paid ──────────────────────────────────────────────────

export function useMarkInvoicePaid() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      invoiceId,
      body,
    }: {
      invoiceId: string;
      body?: InvoiceMarkPaidBody;
    }) =>
      api.post<{ data: { invoice_id: string; status: string; method: string } }>(
        `/invoices/${invoiceId}/mark-paid`,
        body ?? {},
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["invoices"] });
      qc.invalidateQueries({ queryKey: ["dunning"] });
    },
  });
}

export function useRefundInvoice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      invoiceId,
      body,
    }: {
      invoiceId: string;
      body?: RefundBody;
    }) =>
      api.post<{
        data: {
          invoice_id: string;
          refund_id: string;
          amount_cents: number;
          status: string;
        };
      }>(`/invoices/${invoiceId}/refund`, body ?? {}),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["invoices"] });
    },
  });
}

// ── Account credits ────────────────────────────────────────────────────

export function useAccountCredits(accountId: string | undefined) {
  return useQuery({
    queryKey: ["account-credits", accountId],
    queryFn: () =>
      api.get<ListResponse<AccountCredit>>(`/accounts/${accountId}/credits`),
    enabled: !!accountId,
  });
}

export function useIssueAccountCredit() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      accountId,
      body,
    }: {
      accountId: string;
      body: IssueCreditBody;
    }) => api.post<ItemResponse<AccountCredit>>(`/accounts/${accountId}/credits`, body),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ["account-credits", vars.accountId] });
    },
  });
}

// ── Payment methods (Stripe-managed) ───────────────────────────────────

export function useAccountPaymentMethods(accountId: string | undefined) {
  return useQuery({
    queryKey: ["payment-methods", accountId],
    queryFn: () =>
      api.get<ListResponse<PaymentMethod>>(
        `/accounts/${accountId}/payment-methods`,
      ),
    enabled: !!accountId,
  });
}

export function useAttachPaymentMethod() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      accountId,
      paymentMethodId,
    }: {
      accountId: string;
      paymentMethodId: string;
    }) =>
      api.post<{ data: { id: string } }>(
        `/accounts/${accountId}/payment-methods`,
        { payment_method_id: paymentMethodId },
      ),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ["payment-methods", vars.accountId] });
    },
  });
}

// ── Subscriptions ──────────────────────────────────────────────────────

export function useCancelSubscription() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      subscriptionId,
    }: {
      subscriptionId: string;
      accountId: string;
    }) =>
      api.post<{ data: SubscriptionListItem }>(
        `/subscriptions/${subscriptionId}/cancel`,
        {},
      ),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({
        queryKey: ["subscriptions", "by-account", vars.accountId],
      });
      qc.invalidateQueries({ queryKey: ["account-credits", vars.accountId] });
      qc.invalidateQueries({ queryKey: ["accounts", vars.accountId] });
    },
  });
}

// ── Workflow cancellation ──────────────────────────────────────────────

export function useCancelDunning() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ runId, reason }: { runId: string; reason?: string }) =>
      api.post<{ data: { id: string; status: string; resolution: string } }>(
        `/dunning/runs/${runId}/cancel`,
        { reason },
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["workflow-runs", "dunning"] });
      qc.invalidateQueries({ queryKey: ["dunning"] });
    },
  });
}

// ── Ticketing ──────────────────────────────────────────────────────────

export interface TicketsQuery {
  status?: string;
  priority?: string;
  type?: string;
  queue?: string;
  account_id?: string;
  assigned_to?: string;
  mine?: boolean;
  limit?: number;
}

export function useTickets(params: TicketsQuery = {}) {
  const qs = new URLSearchParams();
  if (params.status) qs.set("status", params.status);
  if (params.priority) qs.set("priority", params.priority);
  if (params.type) qs.set("type", params.type);
  if (params.queue) qs.set("queue", params.queue);
  if (params.account_id) qs.set("account_id", params.account_id);
  if (params.assigned_to) qs.set("assigned_to", params.assigned_to);
  if (params.mine) qs.set("mine", "true");
  qs.set("limit", String(params.limit ?? 100));
  const queryStr = qs.toString();
  return useQuery({
    queryKey: ["tickets", queryStr],
    queryFn: () => api.get<ListResponse<Ticket>>(`/tickets?${queryStr}`),
    refetchInterval: 10_000,
  });
}

export function useTicket(id: string | undefined) {
  return useQuery({
    queryKey: ["tickets", id],
    queryFn: () => api.get<ItemResponse<TicketDetail>>(`/tickets/${id}`),
    enabled: !!id,
    refetchInterval: 10_000,
  });
}

export function useAccountTickets(accountId: string | undefined) {
  return useQuery({
    queryKey: ["tickets", "by-account", accountId],
    queryFn: () =>
      api.get<ListResponse<Ticket>>(`/accounts/${accountId}/tickets`),
    enabled: !!accountId,
  });
}

export function useCreateTicket() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: TicketCreateInput) =>
      api.post<ItemResponse<Ticket>>("/tickets", body),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ["tickets"] });
      if (vars.account_id) {
        qc.invalidateQueries({
          queryKey: ["tickets", "by-account", vars.account_id],
        });
      }
    },
  });
}

export function useTransitionTicket() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      ticketId,
      to,
      comment,
    }: {
      ticketId: string;
      to: TicketStatus;
      comment?: string;
    }) =>
      api.post<ItemResponse<Ticket>>(`/tickets/${ticketId}/transition`, {
        to,
        ...(comment ? { comment } : {}),
      }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ["tickets"] });
      qc.invalidateQueries({ queryKey: ["tickets", vars.ticketId] });
    },
  });
}

export function useAddTicketComment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      ticketId,
      body,
      isCustomerVisible,
    }: {
      ticketId: string;
      body: string;
      isCustomerVisible?: boolean;
    }) =>
      api.post(`/tickets/${ticketId}/comments`, {
        body,
        is_customer_visible: isCustomerVisible ?? false,
      }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ["tickets", vars.ticketId] });
    },
  });
}

export function usePatchTicket() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      ticketId,
      patch,
    }: {
      ticketId: string;
      patch: Partial<{
        priority: string;
        assigned_queue: string | null;
        assigned_to: string | null;
        subject: string;
      }>;
    }) => api.patch<ItemResponse<Ticket>>(`/tickets/${ticketId}`, patch),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ["tickets"] });
      qc.invalidateQueries({ queryKey: ["tickets", vars.ticketId] });
    },
  });
}

export function useCancelProvisioning() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ runId, reason }: { runId: string; reason?: string }) =>
      api.post<{ data: { id: string; status: string } }>(
        `/provisioning/runs/${runId}/cancel`,
        { reason },
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["workflow-runs", "provisioning"] });
      qc.invalidateQueries({ queryKey: ["provisioning"] });
    },
  });
}

// ── Technicians ────────────────────────────────────────────────────────

export interface TechniciansQuery {
  status?: string;
  skill?: string;
}

export function useTechnicians(params: TechniciansQuery = {}) {
  const qs = new URLSearchParams();
  if (params.status) qs.set("status", params.status);
  if (params.skill) qs.set("skill", params.skill);
  const queryStr = qs.toString();
  return useQuery({
    queryKey: ["technicians", queryStr],
    queryFn: () =>
      api.get<ListResponse<Technician>>(`/technicians${queryStr ? "?" + queryStr : ""}`),
  });
}

export function useTechnician(id: string | undefined) {
  return useQuery({
    queryKey: ["technicians", id],
    queryFn: () => api.get<ItemResponse<TechnicianDetail>>(`/technicians/${id}`),
    enabled: !!id,
  });
}

export function useCreateTechnician() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: TechnicianCreateInput) =>
      api.post<ItemResponse<Technician>>("/technicians", body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["technicians"] });
    },
  });
}

export function usePatchTechnician() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<TechnicianCreateInput> }) =>
      api.patch<ItemResponse<Technician>>(`/technicians/${id}`, patch),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ["technicians"] });
      qc.invalidateQueries({ queryKey: ["technicians", vars.id] });
    },
  });
}

// ── Dispatch ───────────────────────────────────────────────────────────

export interface DispatchQuery {
  date?: string;
  technician_id?: string;
  status?: string;
}

export function useDispatchAssignments(params: DispatchQuery = {}) {
  const qs = new URLSearchParams();
  if (params.date) qs.set("date", params.date);
  if (params.technician_id) qs.set("technician_id", params.technician_id);
  if (params.status) qs.set("status", params.status);
  const queryStr = qs.toString();
  return useQuery({
    queryKey: ["dispatch", queryStr],
    queryFn: () =>
      api.get<ListResponse<DispatchDetail>>(`/dispatch${queryStr ? "?" + queryStr : ""}`),
    refetchInterval: 15_000,
  });
}

export function useDispatch(id: string | undefined) {
  return useQuery({
    queryKey: ["dispatch", id],
    queryFn: () => api.get<ItemResponse<DispatchDetail>>(`/dispatch/${id}`),
    enabled: !!id,
    refetchInterval: 15_000,
  });
}

export function useCreateDispatchForTicket() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ ticketId, body }: { ticketId: string; body: DispatchCreateInput }) =>
      api.post<ItemResponse<DispatchAssignment>>(`/tickets/${ticketId}/dispatch`, body),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ["tickets", vars.ticketId] });
      qc.invalidateQueries({ queryKey: ["tickets"] });
      qc.invalidateQueries({ queryKey: ["dispatch"] });
    },
  });
}

export function usePatchDispatch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      patch,
    }: {
      id: string;
      patch: Partial<DispatchCreateInput> & { technician_id?: string };
    }) => api.patch<ItemResponse<DispatchAssignment>>(`/dispatch/${id}`, patch),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ["dispatch"] });
      qc.invalidateQueries({ queryKey: ["dispatch", vars.id] });
    },
  });
}

export function useTransitionDispatch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      to,
      note,
    }: {
      id: string;
      to: DispatchStatus;
      note?: string;
    }) =>
      api.post<ItemResponse<DispatchAssignment>>(`/dispatch/${id}/transition`, {
        to,
        ...(note ? { note } : {}),
      }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ["dispatch"] });
      qc.invalidateQueries({ queryKey: ["dispatch", vars.id] });
      qc.invalidateQueries({ queryKey: ["tickets"] });
    },
  });
}

export function useTechnicianSchedule(techId: string | undefined) {
  return useQuery({
    queryKey: ["technician-schedule", techId],
    queryFn: () => api.get<{ data: TechnicianSchedule }>(`/technicians/${techId}/schedule`),
    enabled: !!techId,
  });
}

export interface WeeklyPatternInput {
  weekday: number;
  start_time: string;
  end_time: string;
  effective_from?: string;
  effective_until?: string | null;
}

export function useUpdateWeeklyPattern() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      techId,
      weekly_pattern,
    }: {
      techId: string;
      weekly_pattern: WeeklyPatternInput[];
    }) => api.put<{ data: { weekly_pattern: WeeklySlot[] } }>(`/technicians/${techId}/schedule`, { weekly_pattern }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ["technician-schedule", vars.techId] });
    },
  });
}

export function useCreateException() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      techId,
      body,
    }: {
      techId: string;
      body: { kind: ScheduleExceptionKind; starts_at: string; ends_at: string; notes?: string };
    }) => api.post<{ data: ScheduleException }>(`/technicians/${techId}/exceptions`, body),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ["technician-schedule", vars.techId] });
    },
  });
}

export function usePatchException() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      exId,
      patch,
    }: {
      techId: string;
      exId: string;
      patch: Partial<{ kind: ScheduleExceptionKind; starts_at: string; ends_at: string; notes: string | null }>;
    }) => api.patch<{ data: ScheduleException }>(`/exceptions/${exId}`, patch),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ["technician-schedule", vars.techId] });
    },
  });
}

export function useDeleteException() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ exId }: { techId: string; exId: string }) =>
      api.delete(`/exceptions/${exId}`),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ["technician-schedule", vars.techId] });
    },
  });
}

export function useAvailableTechnicians(params: { start: string; end: string; skill?: string }) {
  const qs = new URLSearchParams({ start: params.start, end: params.end });
  if (params.skill) qs.set("skill", params.skill);
  const queryStr = qs.toString();
  return useQuery({
    queryKey: ["available-technicians", queryStr],
    queryFn: () => api.get<{ data: AvailableTechnician[] }>(`/dispatch/available-technicians?${queryStr}`),
    enabled: !!(params.start && params.end),
  });
}

export function useTechnicianAssignments(
  techId: string | undefined,
  params: { from?: string; to?: string } = {},
) {
  const qs = new URLSearchParams();
  if (params.from) qs.set("from", params.from);
  if (params.to) qs.set("to", params.to);
  const queryStr = qs.toString();
  return useQuery({
    queryKey: ["technician-assignments", techId, queryStr],
    queryFn: () =>
      api.get<ListResponse<DispatchDetail>>(
        `/technicians/${techId}/assignments${queryStr ? "?" + queryStr : ""}`,
      ),
    enabled: !!techId,
  });
}

// ── Order intake (POST /accounts/order) ────────────────────────────────

export function useCreateOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (order: OrderInput) =>
      api.post<ItemResponse<OrderResponse>>("/accounts/order", order),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["accounts"] });
      qc.invalidateQueries({ queryKey: ["workflow-runs", "provisioning"] });
    },
  });
}

// ── Workflow runs (billing / dunning / provisioning) ───────────────────

export type WorkflowKind = "billing" | "dunning" | "provisioning";

interface WorkflowRunListMap {
  billing: BillingRun;
  dunning: DunningRun;
  provisioning: ProvisioningRun;
}

export function useWorkflowRuns<K extends WorkflowKind>(
  kind: K,
  params: { limit?: number } = {},
) {
  const limit = params.limit ?? 50;
  return useQuery({
    queryKey: ["workflow-runs", kind, { limit }],
    queryFn: () =>
      api.get<ListResponse<WorkflowRunListMap[K]>>(
        `/${kind}/runs?limit=${limit}`,
      ),
    // Workflow run status changes frequently while a workflow is in flight,
    // so re-poll every 5s. The page-level useWorkflowRuns hook will see
    // updates without manual refresh.
    refetchInterval: 5_000,
  });
}

export function useWorkflowRun<K extends WorkflowKind>(
  kind: K,
  id: string | undefined,
) {
  return useQuery({
    queryKey: ["workflow-runs", kind, id],
    queryFn: () =>
      api.get<ItemResponse<WorkflowRunListMap[K]>>(`/${kind}/runs/${id}`),
    enabled: !!id,
    refetchInterval: 5_000,
  });
}

export function useInvoice(id: string | undefined) {
  return useQuery({
    queryKey: ["invoices", id],
    queryFn: () => api.get<ItemResponse<Invoice>>(`/invoices/${id}`),
    enabled: !!id,
  });
}

// ── Catalog: Products ──────────────────────────────────────────────────

export interface ProductsQuery {
  category_id?: string;
  is_active?: boolean;
}

export function useProducts(params: ProductsQuery = {}) {
  const qs = new URLSearchParams();
  if (params.category_id) qs.set("category_id", params.category_id);
  if (params.is_active !== undefined) qs.set("is_active", String(params.is_active));
  const queryStr = qs.toString();
  return useQuery({
    queryKey: ["products", queryStr],
    queryFn: () =>
      api.get<ListResponse<Product>>(`/products${queryStr ? "?" + queryStr : ""}`),
  });
}

export function useProduct(id: string | undefined) {
  return useQuery({
    queryKey: ["products", id],
    queryFn: () => api.get<ItemResponse<Product>>(`/products/${id}`),
    enabled: !!id,
  });
}

export function useCreateProduct() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: ProductCreateInput) =>
      api.post<ItemResponse<Product>>("/products", body),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["products"] }); },
  });
}

export function usePatchProduct() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<ProductCreateInput> }) =>
      api.patch<ItemResponse<Product>>(`/products/${id}`, patch),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ["products"] });
      qc.invalidateQueries({ queryKey: ["products", vars.id] });
    },
  });
}

export function useDeleteProduct() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, hard }: { id: string; hard?: boolean }) =>
      api.delete<ItemResponse<Product>>(`/products/${id}${hard ? "?hard=true" : ""}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["products"] }); },
  });
}

// ── Catalog: Product Categories ───────────────────────────────────────

export function useProductCategories() {
  return useQuery({
    queryKey: ["product-categories"],
    queryFn: () => api.get<ListResponse<ProductCategory>>("/product-categories"),
  });
}

export function useProductCategory(id: string | undefined) {
  return useQuery({
    queryKey: ["product-categories", id],
    queryFn: () => api.get<ItemResponse<ProductCategory>>(`/product-categories/${id}`),
    enabled: !!id,
  });
}

export function useCreateProductCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { name: string; parent_id?: string; sort_order?: number }) =>
      api.post<ItemResponse<ProductCategory>>("/product-categories", body),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["product-categories"] }); },
  });
}

export function usePatchProductCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      patch,
    }: {
      id: string;
      patch: Partial<{ name: string; parent_id: string | null; sort_order: number }>;
    }) => api.patch<ItemResponse<ProductCategory>>(`/product-categories/${id}`, patch),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["product-categories"] }); },
  });
}

export function useDeleteProductCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/product-categories/${id}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["product-categories"] }); },
  });
}

// ── Catalog: Bundles ──────────────────────────────────────────────────

export function useBundles() {
  return useQuery({
    queryKey: ["bundles"],
    queryFn: () => api.get<ListResponse<Bundle>>("/bundles"),
  });
}

export function useBundle(id: string | undefined) {
  return useQuery({
    queryKey: ["bundles", id],
    queryFn: () => api.get<ItemResponse<Bundle>>(`/bundles/${id}`),
    enabled: !!id,
  });
}

export function useCreateBundle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: BundleCreateInput) =>
      api.post<ItemResponse<Bundle>>("/bundles", body),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["bundles"] }); },
  });
}

export function usePatchBundle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<BundleCreateInput> }) =>
      api.patch<ItemResponse<Bundle>>(`/bundles/${id}`, patch),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ["bundles"] });
      qc.invalidateQueries({ queryKey: ["bundles", vars.id] });
    },
  });
}

export function useDeleteBundle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/bundles/${id}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["bundles"] }); },
  });
}

export function useAddBundleProduct() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ bundleId, productId }: { bundleId: string; productId: string }) =>
      api.post<ItemResponse<BundleProduct>>(`/bundles/${bundleId}/products`, { product_id: productId }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ["bundles", vars.bundleId] });
    },
  });
}

export function useRemoveBundleProduct() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ bundleId, productId }: { bundleId: string; productId: string }) =>
      api.delete(`/bundles/${bundleId}/products/${productId}`),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ["bundles", vars.bundleId] });
    },
  });
}

// ── Catalog: Discounts ────────────────────────────────────────────────

export function useDiscounts() {
  return useQuery({
    queryKey: ["discounts"],
    queryFn: () => api.get<ListResponse<Discount>>("/discounts"),
  });
}

export function useDiscount(id: string | undefined) {
  return useQuery({
    queryKey: ["discounts", id],
    queryFn: () => api.get<ItemResponse<Discount>>(`/discounts/${id}`),
    enabled: !!id,
  });
}

export function useCreateDiscount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: DiscountCreateInput) =>
      api.post<ItemResponse<Discount>>("/discounts", body),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["discounts"] }); },
  });
}

export function usePatchDiscount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<DiscountCreateInput> }) =>
      api.patch<ItemResponse<Discount>>(`/discounts/${id}`, patch),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ["discounts"] });
      qc.invalidateQueries({ queryKey: ["discounts", vars.id] });
    },
  });
}

export function useDeleteDiscount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/discounts/${id}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["discounts"] }); },
  });
}

// ── Catalog: Fees ─────────────────────────────────────────────────────

export function useFees() {
  return useQuery({
    queryKey: ["fees"],
    queryFn: () => api.get<ListResponse<Fee>>("/fees"),
  });
}

export function useFee(id: string | undefined) {
  return useQuery({
    queryKey: ["fees", id],
    queryFn: () => api.get<ItemResponse<Fee>>(`/fees/${id}`),
    enabled: !!id,
  });
}

export function useCreateFee() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: FeeCreateInput) =>
      api.post<ItemResponse<Fee>>("/fees", body),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["fees"] }); },
  });
}

export function usePatchFee() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<FeeCreateInput> }) =>
      api.patch<ItemResponse<Fee>>(`/fees/${id}`, patch),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ["fees"] });
      qc.invalidateQueries({ queryKey: ["fees", vars.id] });
    },
  });
}

export function useDeleteFee() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/fees/${id}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["fees"] }); },
  });
}

// ── Analytics ──────────────────────────────────────────────────────────

export function useKpis(params: { from?: string; to?: string } = {}) {
  const qs = new URLSearchParams();
  if (params.from) qs.set("from", params.from);
  if (params.to) qs.set("to", params.to);
  const queryStr = qs.toString();
  return useQuery({
    queryKey: ["analytics", "kpis", queryStr],
    queryFn: () =>
      api.get<{ data: KpiSnapshot }>(`/analytics/kpis${queryStr ? "?" + queryStr : ""}`),
    refetchInterval: 60_000,
  });
}

export function useTrends(params: { days?: number } = {}) {
  const days = params.days ?? 30;
  return useQuery({
    queryKey: ["analytics", "trends", days],
    queryFn: () => api.get<{ data: TrendsResponse }>(`/analytics/trends?days=${days}`),
    refetchInterval: 60_000,
  });
}

// ── Audit log ──────────────────────────────────────────────────────────

export function useAuditLog(filters: AuditFilters = {}) {
  const qs = new URLSearchParams();
  if (filters.account_id !== undefined) qs.set("account_id", filters.account_id);
  if (filters.actor) qs.set("actor", filters.actor);
  if (filters.action) qs.set("action", filters.action);
  if (filters.entity_type) qs.set("entity_type", filters.entity_type);
  if (filters.entity_id) qs.set("entity_id", filters.entity_id);
  if (filters.from) qs.set("from", filters.from);
  if (filters.to) qs.set("to", filters.to);
  if (filters.q) qs.set("q", filters.q);
  qs.set("limit", String(filters.limit ?? 50));
  qs.set("offset", String(filters.offset ?? 0));
  const queryStr = qs.toString();
  return useQuery({
    queryKey: ["audit", queryStr],
    queryFn: () => api.get<AuditListResponse>(`/audit?${queryStr}`),
    placeholderData: (prev) => prev,
  });
}

export function useAuditActions() {
  return useQuery({
    queryKey: ["audit", "distinct", "actions"],
    queryFn: () => api.get<{ data: string[] }>("/audit/distinct/actions"),
    staleTime: 5 * 60 * 1000,
  });
}

export function useAuditEntityTypes() {
  return useQuery({
    queryKey: ["audit", "distinct", "entity-types"],
    queryFn: () => api.get<{ data: string[] }>("/audit/distinct/entity-types"),
    staleTime: 5 * 60 * 1000,
  });
}

export function useAuditActors() {
  return useQuery({
    queryKey: ["audit", "distinct", "actors"],
    queryFn: () => api.get<{ data: string[] }>("/audit/distinct/actors"),
    staleTime: 5 * 60 * 1000,
  });
}

export interface IncidentsQuery {
  status?: string;
  from?: string;
  to?: string;
}

export function useIncidents(params: IncidentsQuery = {}) {
  const qs = new URLSearchParams();
  if (params.status) qs.set("status", params.status);
  if (params.from) qs.set("from", params.from);
  if (params.to) qs.set("to", params.to);
  const queryStr = qs.toString();
  return useQuery({
    queryKey: ["incidents", queryStr],
    queryFn: () =>
      api.get<ListResponse<Incident>>(`/incidents${queryStr ? "?" + queryStr : ""}`),
    refetchInterval: 15_000,
  });
}

export function useIncident(id: string | undefined) {
  return useQuery({
    queryKey: ["incidents", id],
    queryFn: () => api.get<ItemResponse<IncidentDetail>>(`/incidents/${id}`),
    enabled: !!id,
    refetchInterval: 15_000,
  });
}

export function useCreateIncident() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: IncidentCreateInput) =>
      api.post<{ data: Incident; child_results: ChildLinkResult[] }>("/incidents", body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["incidents"] });
      qc.invalidateQueries({ queryKey: ["tickets"] });
    },
  });
}

export function useLinkChild() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      incidentId,
      childTicketId,
    }: {
      incidentId: string;
      childTicketId: string;
    }) =>
      api.post<{ data: { parent_id: string; child_id: string } }>(
        `/incidents/${incidentId}/link`,
        { child_ticket_id: childTicketId },
      ),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ["incidents", vars.incidentId] });
      qc.invalidateQueries({ queryKey: ["incidents"] });
      qc.invalidateQueries({ queryKey: ["tickets"] });
    },
  });
}

export function useUnlinkChild() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      incidentId,
      childId,
    }: {
      incidentId: string;
      childId: string;
    }) =>
      api.delete<{ data: { parent_id: string; child_id: string; unlinked: boolean } }>(
        `/incidents/${incidentId}/link/${childId}`,
      ),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ["incidents", vars.incidentId] });
      qc.invalidateQueries({ queryKey: ["incidents"] });
      qc.invalidateQueries({ queryKey: ["tickets"] });
    },
  });
}

export function usePromoteToIncident() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      ticketId,
      childTicketIds,
    }: {
      ticketId: string;
      childTicketIds?: string[];
    }) =>
      api.post<{ data: Incident; child_results: ChildLinkResult[] }>(
        `/tickets/${ticketId}/promote`,
        childTicketIds ? { child_ticket_ids: childTicketIds } : {},
      ),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ["tickets"] });
      qc.invalidateQueries({ queryKey: ["tickets", vars.ticketId] });
      qc.invalidateQueries({ queryKey: ["incidents"] });
    },
  });
}

// ── Operator Users ────────────────────────────────────────────────────

export function useUsers(params: { role?: string; status?: string; q?: string } = {}) {
  const qs = new URLSearchParams();
  if (params.role) qs.set("role", params.role);
  if (params.status) qs.set("status", params.status);
  if (params.q) qs.set("q", params.q);
  const query = qs.toString();
  return useQuery({
    queryKey: ["users", params],
    queryFn: () => api.get<{ data: User[]; count: number }>(`/users${query ? `?${query}` : ""}`),
  });
}

export function useUser(id: string | undefined) {
  return useQuery({
    queryKey: ["users", id],
    queryFn: () => api.get<{ data: User }>(`/users/${id}`),
    enabled: !!id,
  });
}

export function useCreateUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UserCreateInput) =>
      api.post<UserCreateResponse>("/users", input),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["users"] }); },
  });
}

export function usePatchUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UserPatchInput }) =>
      api.patch<{ data: User }>(`/users/${id}`, input),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ["users"] });
      qc.invalidateQueries({ queryKey: ["users", vars.id] });
    },
  });
}

export function useDisableUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<{ data: User }>(`/users/${id}/disable`, {}),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["users"] }); },
  });
}

export function useEnableUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<{ data: User }>(`/users/${id}/enable`, {}),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["users"] }); },
  });
}

export function useResetUserPassword() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api.post<{ temp_password: string }>(`/users/${id}/reset-password`, {}),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["users"] }); },
  });
}

// ── Org Settings ──────────────────────────────────────────────────────

export function useOrgSettings() {
  return useQuery({
    queryKey: ["org-settings"],
    queryFn: () => api.get<{ data: OrgSettings }>("/settings"),
    staleTime: 5 * 60 * 1000,
  });
}

export function useUpdateSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: OrgSettingsPatchInput) =>
      api.patch<{ data: OrgSettings }>("/settings", input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["org-settings"] });
    },
  });
}

// ── Reports ──────────────────────────────────────────────────────────

export function useReportsIndex() {
  return useQuery({
    queryKey: ["reports", "index"],
    queryFn: () => api.get<{ data: ReportSummary[] }>("/reports"),
    staleTime: 5 * 60 * 1000,
  });
}

export function useReport(name: string, params: Record<string, string | number>) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    qs.set(k, String(v));
  }
  const queryStr = qs.toString();
  return useQuery({
    queryKey: ["reports", name, queryStr],
    queryFn: () => api.get<ReportResult>(`/reports/${name}?${queryStr}`),
    enabled: queryStr.length > 0,
  });
}

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? "/api/v1";

export async function downloadCsv(
  name: string,
  params: Record<string, string | number>,
): Promise<void> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    qs.set(k, String(v));
  }
  const token = (() => {
    try { return localStorage.getItem("conduit-jwt"); } catch { return null; }
  })();
  const headers: HeadersInit = { accept: "text/csv" };
  if (token) headers["authorization"] = `Bearer ${token}`;
  const res = await fetch(`${API_BASE}/reports/${name}.csv?${qs.toString()}`, { headers });
  if (!res.ok) throw new Error(`CSV download failed: HTTP ${res.status}`);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}


// ── Coverage Areas ─────────────────────────────────────────────────────

export function useCoverageAreas(active?: boolean) {
  const qs = active !== undefined ? `?active=${active}` : "";
  return useQuery({
    queryKey: ["coverage-areas", { active }],
    queryFn: () => api.get<ListResponse<CoverageArea>>(`/coverage-areas${qs}`),
  });
}

export function useCoverageArea(id: string | undefined) {
  return useQuery({
    queryKey: ["coverage-areas", id],
    queryFn: () => api.get<ItemResponse<CoverageAreaDetail>>(`/coverage-areas/${id}`),
    enabled: !!id,
  });
}

export function useCreateCoverageArea() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CoverageAreaCreateInput) =>
      api.post<ItemResponse<CoverageArea>>("/coverage-areas", input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["coverage-areas"] });
    },
  });
}

export function usePatchCoverageArea() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...patch }: { id: string } & CoverageAreaPatchInput) =>
      api.patch<ItemResponse<CoverageArea>>(`/coverage-areas/${id}`, patch),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ["coverage-areas"] });
      qc.invalidateQueries({ queryKey: ["coverage-areas", vars.id] });
    },
  });
}

export function useDeleteCoverageArea() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, hard }: { id: string; hard?: boolean }) =>
      api.delete<{ data: { id: string } }>(`/coverage-areas/${id}${hard ? "?hard=true" : ""}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["coverage-areas"] });
    },
  });
}

export function useLinkProductToArea() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ areaId, product_id, override_price_cents }: {
      areaId: string;
      product_id: string;
      override_price_cents?: number;
    }) =>
      api.post<{ data: { coverage_area_id: string; product_id: string } }>(
        `/coverage-areas/${areaId}/products`,
        { product_id, override_price_cents },
      ),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ["coverage-areas", vars.areaId] });
      qc.invalidateQueries({ queryKey: ["coverage-areas"] });
    },
  });
}

export function useUnlinkProductFromArea() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ areaId, productId }: { areaId: string; productId: string }) =>
      api.delete<{ data: { unlinked: boolean } }>(`/coverage-areas/${areaId}/products/${productId}`),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ["coverage-areas", vars.areaId] });
    },
  });
}

export function useCheckCoverage(lat?: number, lng?: number) {
  return useQuery({
    queryKey: ["coverage-check", lat, lng],
    queryFn: () =>
      api.get<CoverageCheckResponse>(`/coverage-areas/check?lat=${lat}&lng=${lng}`),
    enabled: lat !== undefined && lng !== undefined,
  });
}

// ── Communications ─────────────────────────────────────────────────────

import type {
  CommunicationTemplate,
  CommunicationTemplateCreateInput,
  CommunicationTemplatePatchInput,
  CommunicationSend,
  CommunicationPreview,
  CommunicationSendFilters,
} from "./types";

export function useCommunicationTemplates(params: { channel?: string; active?: boolean } = {}) {
  const qs = new URLSearchParams();
  if (params.channel) qs.set("channel", params.channel);
  if (params.active !== undefined) qs.set("active", String(params.active));
  const queryStr = qs.toString();
  return useQuery({
    queryKey: ["communication-templates", queryStr],
    queryFn: () =>
      api.get<ListResponse<CommunicationTemplate>>(
        `/communication-templates${queryStr ? "?" + queryStr : ""}`,
      ),
  });
}

export function useCommunicationTemplate(id: string | undefined) {
  return useQuery({
    queryKey: ["communication-templates", id],
    queryFn: () =>
      api.get<ItemResponse<CommunicationTemplate>>(`/communication-templates/${id}`),
    enabled: !!id,
  });
}

export function useCreateTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CommunicationTemplateCreateInput) =>
      api.post<ItemResponse<CommunicationTemplate>>("/communication-templates", input),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["communication-templates"] }); },
  });
}

export function usePatchTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: CommunicationTemplatePatchInput }) =>
      api.patch<ItemResponse<CommunicationTemplate>>(`/communication-templates/${id}`, patch),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ["communication-templates"] });
      qc.invalidateQueries({ queryKey: ["communication-templates", vars.id] });
    },
  });
}

export function useDeleteTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, hard }: { id: string; hard?: boolean }) =>
      api.delete<ItemResponse<CommunicationTemplate>>(
        `/communication-templates/${id}${hard ? "?hard=true" : ""}`,
      ),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["communication-templates"] }); },
  });
}

export function useCommunicationSends(filters: CommunicationSendFilters = {}) {
  const qs = new URLSearchParams();
  if (filters.account_id)   qs.set("account_id",   filters.account_id);
  if (filters.template_key) qs.set("template_key", filters.template_key);
  if (filters.channel)      qs.set("channel",       filters.channel);
  if (filters.status)       qs.set("status",        filters.status);
  if (filters.from)         qs.set("from",          filters.from);
  if (filters.to)           qs.set("to",            filters.to);
  qs.set("limit",  String(filters.limit  ?? 50));
  qs.set("offset", String(filters.offset ?? 0));
  const queryStr = qs.toString();
  return useQuery({
    queryKey: ["communications", queryStr],
    queryFn: () => api.get<ListResponse<CommunicationSend>>(`/communications?${queryStr}`),
    placeholderData: (prev) => prev,
  });
}

export function useCommunicationSend(id: string | undefined) {
  return useQuery({
    queryKey: ["communications", id],
    queryFn: () => api.get<ItemResponse<CommunicationSend>>(`/communications/${id}`),
    enabled: !!id,
  });
}

export function usePreviewCommunication() {
  return useMutation({
    mutationFn: ({
      template_key,
      context,
      to,
    }: {
      template_key: string;
      context: Record<string, string>;
      to?: string;
    }) =>
      api.post<ItemResponse<CommunicationPreview>>("/communications/preview", {
        template_key,
        context,
        ...(to ? { to } : {}),
      }),
  });
}

export function useSendCommunication() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      template_key,
      context,
      to,
      account_id,
    }: {
      template_key: string;
      context: Record<string, string>;
      to: string;
      account_id?: string;
    }) =>
      api.post<ItemResponse<CommunicationSend>>("/communications/send", {
        template_key,
        context,
        to,
        ...(account_id ? { account_id } : {}),
      }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["communications"] }); },
  });
}

// ── Integrations: API Keys ────────────────────────────────────────────

export function useApiKeys() {
  return useQuery({
    queryKey: ["api-keys"],
    queryFn: () => api.get<{ data: ApiKey[]; count: number }>("/api-keys"),
  });
}

export function useCreateApiKey() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ApiKeyCreateInput) =>
      api.post<ApiKeyCreateResponse>("/api-keys", input),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["api-keys"] }); },
  });
}

export function useRevokeApiKey() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api.post<{ data: { id: string } }>(`/api-keys/${id}/revoke`, {}),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["api-keys"] }); },
  });
}

export function useDeleteApiKey() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`/api-keys/${id}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["api-keys"] }); },
  });
}

// ── Integrations: Webhook Subscriptions ──────────────────────────────

export function useWebhookSubscriptions() {
  return useQuery({
    queryKey: ["webhook-subscriptions"],
    queryFn: () => api.get<{ data: WebhookSubscription[]; count: number }>("/webhook-subscriptions"),
  });
}

export function useCreateWebhookSubscription() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: WebhookSubscriptionCreateInput) =>
      api.post<WebhookSubscriptionCreateResponse>("/webhook-subscriptions", input),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["webhook-subscriptions"] }); },
  });
}

export function usePatchWebhookSubscription() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: WebhookSubscriptionPatchInput }) =>
      api.patch<{ data: WebhookSubscription }>(`/webhook-subscriptions/${id}`, patch),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["webhook-subscriptions"] }); },
  });
}

export function useDeleteWebhookSubscription() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`/webhook-subscriptions/${id}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["webhook-subscriptions"] }); },
  });
}

export function useTestWebhookDelivery() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api.post<{ data: WebhookDelivery }>(`/webhook-subscriptions/${id}/test`, {}),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["webhook-deliveries"] }); },
  });
}

// ── Integrations: Webhook Deliveries ─────────────────────────────────

export function useWebhookDeliveries(subscriptionId?: string) {
  const qs = subscriptionId ? `?subscription_id=${subscriptionId}` : "";
  return useQuery({
    queryKey: ["webhook-deliveries", subscriptionId],
    queryFn: () => api.get<{ data: WebhookDelivery[]; count: number }>(`/webhook-deliveries${qs}`),
  });
}

export function useWebhookDelivery(id: string) {
  return useQuery({
    queryKey: ["webhook-deliveries", id],
    queryFn: () => api.get<{ data: WebhookDelivery }>(`/webhook-deliveries/${id}`),
    enabled: !!id,
  });
}

export function useRetryWebhookDelivery() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api.post<{ data: WebhookDelivery }>(`/webhook-deliveries/${id}/retry`, {}),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["webhook-deliveries"] }); },
  });
}

// ── Knowledge Base ─────────────────────────────────────────────────────

import type {
  KbArticle,
  KbArticleCreateInput,
  KbArticlePatchInput,
  KbTag,
} from "./types";

export function useKbTags() {
  return useQuery({
    queryKey: ["kb-tags"],
    queryFn: () => api.get<ListResponse<KbTag>>("/kb/tags"),
  });
}

interface UseKbArticlesParams {
  tag?: string;
  q?: string;
  published?: string;
}

export function useKbArticles(params: UseKbArticlesParams = {}) {
  const qs = new URLSearchParams();
  if (params.tag) qs.set("tag", params.tag);
  if (params.q) qs.set("q", params.q);
  if (params.published !== undefined) qs.set("published", params.published);
  const queryStr = qs.toString();
  return useQuery({
    queryKey: ["kb-articles", params],
    queryFn: () =>
      api.get<ListResponse<KbArticle>>(
        `/kb/articles${queryStr ? `?${queryStr}` : ""}`,
      ),
  });
}

export function useKbArticle(slug: string | undefined) {
  return useQuery({
    queryKey: ["kb-articles", slug],
    queryFn: () => api.get<ItemResponse<KbArticle>>(`/kb/articles/${slug}`),
    enabled: !!slug,
  });
}

export function useCreateKbArticle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: KbArticleCreateInput) =>
      api.post<ItemResponse<KbArticle>>("/kb/articles", input),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["kb-articles"] }); },
  });
}

export function usePatchKbArticle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ slug, patch }: { slug: string; patch: KbArticlePatchInput }) =>
      api.patch<ItemResponse<KbArticle>>(`/kb/articles/${slug}`, patch),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ["kb-articles"] });
      qc.invalidateQueries({ queryKey: ["kb-articles", vars.slug] });
    },
  });
}

export function useDeleteKbArticle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (slug: string) => api.delete<void>(`/kb/articles/${slug}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["kb-articles"] }); },
  });
}

export function useKbPublish() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (slug: string) =>
      api.post<ItemResponse<KbArticle>>(`/kb/articles/${slug}/publish`, {}),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["kb-articles"] }); },
  });
}

export function useKbUnpublish() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (slug: string) =>
      api.post<ItemResponse<KbArticle>>(`/kb/articles/${slug}/unpublish`, {}),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["kb-articles"] }); },
  });
}


