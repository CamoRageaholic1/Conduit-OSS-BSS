// React Query hooks for Conduit API endpoints.
//
// Pattern: one hook per resource list / detail / mutation. Each owns its
// query key. Invalidate by key after a mutation that changes the
// underlying resource (e.g. a new order invalidates the workflow runs).

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";

import { api } from "./client";
import type {
  Account,
  AccountDetail,
  BillingRun,
  DunningRun,
  Invoice,
  ItemResponse,
  ListResponse,
  OrderInput,
  OrderResponse,
  ProvisioningRun,
  SubscriptionListItem,
} from "./types";

type AccountActionResponse = ItemResponse<Account>;
type InvoiceMarkPaidBody = {
  method?: "check" | "cash" | "ach" | "wire" | "manual";
  reference?: string;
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
