// TanStack Query hooks for the Conduit Inventory API.
//
// All requests hit /api/inventory/* which Caddy proxies to
// the inventory backend at localhost:5001. The Conduit JWT
// is attached automatically by the shared api client (reads
// from localStorage under key "conduit-jwt").

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "./client";
import type {
  CreateItemInput,
  CreateTransactionInput,
  GroupedInventory,
  InventoryAuditLog,
  InventoryDashboard,
  InventoryItem,
  InventoryTransaction,
  PatchItemInput,
} from "./types-inventory";

// Inventory API responses wrap data in { ok, data }.
interface InvOk<T> { ok: boolean; data: T; }

const INV = "/inventory";

// ── Items ──────────────────────────────────────────────────────────────

export interface ItemsQuery {
  search?: string;
  status?: string;
}

export function useInventoryItems(params: ItemsQuery = {}) {
  const qs = new URLSearchParams();
  if (params.search) qs.set("search", params.search);
  if (params.status) qs.set("status", params.status);
  const query = qs.toString();
  return useQuery({
    queryKey:    ["inventory-items", query],
    queryFn:     () => api.get<InvOk<GroupedInventory>>(`${INV}/items${query ? `?${query}` : ""}`),
    refetchInterval: 30_000,
  });
}

export function useItem(category: string | undefined, id: string | undefined) {
  return useQuery({
    queryKey: ["inventory-item", id],
    queryFn:  () => api.get<InvOk<InventoryItem>>(
      `${INV}/items/${encodeURIComponent(category!)}/${id}`
    ),
    enabled: !!category && !!id,
  });
}

export function useCreateItem(category: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateItemInput) =>
      api.post<InvOk<InventoryItem>>(
        `${INV}/items/${encodeURIComponent(category)}`,
        body,
      ),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["inventory-items"] }); },
  });
}

export function usePatchItem(category: string, id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: PatchItemInput) =>
      api.patch<InvOk<InventoryItem>>(
        `${INV}/items/${encodeURIComponent(category)}/${id}`,
        patch,
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["inventory-items"] });
      qc.invalidateQueries({ queryKey: ["inventory-item", id] });
    },
  });
}

export function useDeleteItem(category: string, id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      api.delete<InvOk<{ message: string }>>(
        `${INV}/items/${encodeURIComponent(category)}/${id}`,
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["inventory-items"] });
      qc.invalidateQueries({ queryKey: ["inventory-item", id] });
    },
  });
}

// ── Transactions ───────────────────────────────────────────────────────

export function useTransactions(itemId?: string) {
  const qs = itemId ? `?itemId=${itemId}` : "";
  return useQuery({
    queryKey: ["inventory-transactions", itemId],
    queryFn:  () => api.get<InvOk<InventoryTransaction[]>>(`${INV}/transactions${qs}`),
    refetchInterval: 30_000,
  });
}

export function useCreateTransaction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateTransactionInput) =>
      api.post<InvOk<{ transaction: InventoryTransaction; item: InventoryItem }>>(
        `${INV}/transactions`,
        body,
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["inventory-items"] });
      qc.invalidateQueries({ queryKey: ["inventory-transactions"] });
      qc.invalidateQueries({ queryKey: ["inventory-dashboard"] });
    },
  });
}

// ── Audit log ──────────────────────────────────────────────────────────

export interface AuditLogQuery {
  docId?:      string;
  collection?: string;
  action?:     string;
  userId?:     string;
  limit?:      number;
}

export function useAuditLog(params: AuditLogQuery = {}) {
  const qs = new URLSearchParams();
  if (params.docId)      qs.set("docId",      params.docId);
  if (params.collection) qs.set("collection", params.collection);
  if (params.action)     qs.set("action",     params.action);
  if (params.userId)     qs.set("userId",     params.userId);
  qs.set("limit", String(params.limit ?? 200));
  const query = qs.toString();
  return useQuery({
    queryKey: ["inventory-audit", query],
    queryFn:  () => api.get<InvOk<InventoryAuditLog[]>>(`${INV}/audit?${query}`),
  });
}

// ── Dashboard ──────────────────────────────────────────────────────────

export function useInventoryDashboard() {
  return useQuery({
    queryKey:    ["inventory-dashboard"],
    queryFn:     () => api.get<InvOk<InventoryDashboard>>(`${INV}/items/dashboard`),
    refetchInterval: 60_000,
  });
}
