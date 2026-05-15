// TanStack Query hooks for the customer portal.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { customerApi } from "./customerClient";
import type {
  CustomerAccount,
  CustomerInvoice,
  CustomerInvoiceDetail,
  CustomerSubscription,
  CustomerTicket,
  CustomerTicketDetail,
  CustomerUser,
  ItemResponse,
  ListResponse,
  ServiceStatus,
} from "./types";

export function useCustomerMe() {
  return useQuery({
    queryKey: ["customer", "me"],
    queryFn: () =>
      customerApi.get<{ data: CustomerUser & { account: CustomerAccount | null } }>(
        "/customer/me",
      ),
  });
}

export function useCustomerAccount() {
  return useQuery({
    queryKey: ["customer", "account"],
    queryFn: () => customerApi.get<ItemResponse<CustomerAccount>>("/customer/account"),
  });
}

export function useCustomerInvoices(status?: string) {
  const qs = status ? `?status=${status}` : "";
  return useQuery({
    queryKey: ["customer", "invoices", status],
    queryFn: () =>
      customerApi.get<ListResponse<CustomerInvoice>>(`/customer/invoices${qs}`),
  });
}

export function useCustomerInvoice(id: string | undefined) {
  return useQuery({
    queryKey: ["customer", "invoices", id],
    queryFn: () =>
      customerApi.get<ItemResponse<CustomerInvoiceDetail>>(`/customer/invoices/${id}`),
    enabled: !!id,
  });
}

export function useCreateCheckoutSession() {
  return useMutation({
    mutationFn: (invoiceId: string) =>
      customerApi.post<{ data: { url: string | null } }>(
        `/customer/invoices/${invoiceId}/checkout`,
        {},
      ),
    onSuccess: (data) => {
      if (data.data.url) {
        window.location.href = data.data.url;
      }
    },
  });
}

export function useCustomerSubscriptions() {
  return useQuery({
    queryKey: ["customer", "subscriptions"],
    queryFn: () =>
      customerApi.get<ListResponse<CustomerSubscription>>("/customer/subscriptions"),
  });
}

export function useServiceStatus() {
  return useQuery({
    queryKey: ["customer", "service-status"],
    queryFn: () => customerApi.get<{ data: ServiceStatus }>("/customer/service-status"),
    refetchInterval: 60_000,
  });
}

export function useCustomerTickets() {
  return useQuery({
    queryKey: ["customer", "tickets"],
    queryFn: () =>
      customerApi.get<ListResponse<CustomerTicket>>("/customer/tickets"),
  });
}

export function useCustomerTicket(id: string | undefined) {
  return useQuery({
    queryKey: ["customer", "tickets", id],
    queryFn: () =>
      customerApi.get<ItemResponse<CustomerTicketDetail>>(`/customer/tickets/${id}`),
    enabled: !!id,
    refetchInterval: 15_000,
  });
}

export function useCreateCustomerTicket() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      type: string;
      subject: string;
      description?: string;
      priority?: string;
    }) => customerApi.post<ItemResponse<CustomerTicket>>("/customer/tickets", body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["customer", "tickets"] });
    },
  });
}

export function useAddCustomerComment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ ticketId, body }: { ticketId: string; body: string }) =>
      customerApi.post(`/customer/tickets/${ticketId}/comments`, { body }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ["customer", "tickets", vars.ticketId] });
    },
  });
}

export function useChangePassword() {
  return useMutation({
    mutationFn: (body: { current_password: string; new_password: string }) =>
      customerApi.post("/customer/change-password", body),
  });
}
