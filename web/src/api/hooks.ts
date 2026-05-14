// React Query hooks for Conduit API endpoints.
//
// Pattern: one hook per resource list / detail / mutation. Each owns its
// query key. Invalidate by key after a mutation that changes the
// underlying resource (e.g. a new order invalidates the workflow runs).

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";

import { api } from "./client";
import type {
  Account,
  BillingRun,
  DunningRun,
  ItemResponse,
  ListResponse,
  OrderInput,
  OrderResponse,
  ProvisioningRun,
} from "./types";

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
