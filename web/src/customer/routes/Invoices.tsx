import { Link } from "react-router-dom";

import { useCustomerInvoices } from "../api/hooks";
import type { CustomerInvoice } from "../api/types";

function fmtCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

function statusLabel(s: CustomerInvoice["status"]): string {
  const labels: Record<CustomerInvoice["status"], string> = {
    draft: "Draft",
    issued: "Due",
    paid: "Paid",
    partial: "Partially paid",
    overdue: "Overdue",
    void: "Void",
    written_off: "Written off",
  };
  return labels[s] ?? s;
}

export function InvoicesScreen() {
  const invoices = useCustomerInvoices();

  return (
    <div className="portal-page">
      <h1 className="portal-page-title">Your bills</h1>

      {invoices.isLoading ? <p>Loading…</p> : null}
      {invoices.error ? <p className="portal-error">Could not load bills.</p> : null}

      {invoices.data && invoices.data.count === 0 ? (
        <p className="portal-muted">No bills yet.</p>
      ) : null}

      <div className="portal-list">
        {invoices.data?.data.map((inv) => (
          <Link key={inv.id} to={`/customer/invoices/${inv.id}`} className="portal-list-item">
            <div className="portal-list-item-main">
              <span className="portal-list-item-title">{inv.invoice_number}</span>
              <span className={`portal-badge portal-badge-${inv.status}`}>
                {statusLabel(inv.status)}
              </span>
            </div>
            <div className="portal-list-item-meta">
              <span>Due {new Date(inv.due_date).toLocaleDateString()}</span>
              <span className="portal-list-item-amount">
                {fmtCents(inv.total_cents)}
              </span>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
