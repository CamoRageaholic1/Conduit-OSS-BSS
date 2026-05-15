import { Link } from "react-router-dom";

import { useServiceStatus, useCustomerAccount, useCustomerInvoices } from "../api/hooks";

function fmtCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export function CustomerDashboard() {
  const status = useServiceStatus();
  const account = useCustomerAccount();
  const invoices = useCustomerInvoices();

  const s = status.data?.data;
  const a = account.data?.data;
  const unpaidInvoices = invoices.data?.data.filter(
    (i) => !["paid", "void", "written_off"].includes(i.status),
  ) ?? [];

  return (
    <div className="portal-page">
      <h1 className="portal-page-title">Welcome back</h1>
      {a ? <p className="portal-muted">Account {a.account_number}</p> : null}

      {s ? (
        <div className={`portal-status-banner portal-status-${s.status}`}>
          <strong>Service status:</strong> {s.detail}
        </div>
      ) : null}

      <div className="portal-card-grid">
        <div className="portal-card">
          <div className="portal-card-label">Current balance</div>
          <div className="portal-card-value">
            {a ? fmtCents(a.balance_cents) : "…"}
          </div>
          {unpaidInvoices.length > 0 ? (
            <Link to="/customer/invoices" className="portal-card-action">
              {unpaidInvoices.length} unpaid bill{unpaidInvoices.length > 1 ? "s" : ""} &rarr;
            </Link>
          ) : (
            <span className="portal-card-action portal-good">All paid</span>
          )}
        </div>

        <div className="portal-card">
          <div className="portal-card-label">Service</div>
          <div className="portal-card-value">
            {s ? (s.status === "active" ? "Active" : s.status) : "…"}
          </div>
          <Link to="/customer/account" className="portal-card-action">View details &rarr;</Link>
        </div>

        <div className="portal-card">
          <div className="portal-card-label">Support</div>
          <div className="portal-card-value">
            <Link to="/customer/tickets/new" className="portal-btn portal-btn-primary portal-btn-sm">
              Open a ticket
            </Link>
          </div>
          <Link to="/customer/tickets" className="portal-card-action">View tickets &rarr;</Link>
        </div>
      </div>
    </div>
  );
}
