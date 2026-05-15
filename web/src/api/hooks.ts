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
  BillingRun,
  DunningRun,
  Invoice,
  ItemResponse,
  ListResponse,
  OrderInput,
  OrderResponse,
  PaymentMethod,
  ProvisioningRun,
  SubscriptionListItem,
  Ticket,
  TicketCreateInput,
  TicketDetail,
  TicketStatus,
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
