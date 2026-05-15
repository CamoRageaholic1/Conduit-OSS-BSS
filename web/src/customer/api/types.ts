// Types for the customer portal API responses.

export interface CustomerUser {
  id: string;
  email: string;
  account_id: string;
  last_login_at: string | null;
}

export interface CustomerAccount {
  id: string;
  account_number: string;
  status: string;
  billing_day: number | null;
  balance_cents: number;
  address_line1: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  first_name: string | null;
  last_name: string | null;
  contact_email: string | null;
  contact_phone: string | null;
}

export interface CustomerInvoice {
  id: string;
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

export interface InvoiceLine {
  id: string;
  description: string;
  quantity: number;
  unit_price_cents: number;
  total_cents: number;
}

export interface CustomerInvoiceDetail extends CustomerInvoice {
  line_items: InvoiceLine[] | null;
}

export interface CustomerSubscription {
  id: string;
  product_name: string;
  status: "active";
  billing_period: "monthly" | "annual" | "one_time";
  started_at: string | null;
  quantity: number;
  price_cents: number;
}

export interface ServiceStatus {
  status: "active" | "suspended" | "outage" | "install_scheduled" | string;
  detail: string;
}

export interface CustomerTicket {
  id: string;
  ticket_number: string;
  type: string;
  status: string;
  priority: string;
  subject: string;
  opened_at: string;
  updated_at: string;
}

export interface TicketComment {
  id: string;
  author: string;
  body: string;
  created_at: string;
}

export interface CustomerTicketDetail extends CustomerTicket {
  description: string | null;
  comments: TicketComment[];
}

export interface ListResponse<T> {
  data: T[];
  count: number;
}

export interface ItemResponse<T> {
  data: T;
}
