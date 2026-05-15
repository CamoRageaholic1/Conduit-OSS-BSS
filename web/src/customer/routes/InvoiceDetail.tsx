import { useParams, useSearchParams } from "react-router-dom";

import { useCreateCheckoutSession, useCustomerInvoice } from "../api/hooks";

function fmtCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export function InvoiceDetailScreen() {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const paid = searchParams.get("paid") === "1";

  const invoice = useCustomerInvoice(id);
  const checkout = useCreateCheckoutSession();

  const inv = invoice.data?.data;

  return (
    <div className="portal-page">
      <h1 className="portal-page-title">
        {inv ? `Bill ${inv.invoice_number}` : "Bill"}
      </h1>

      {paid ? (
        <div className="portal-alert portal-alert-success">
          Payment received. Thank you!
        </div>
      ) : null}

      {invoice.isLoading ? <p>Loading…</p> : null}
      {invoice.error ? <p className="portal-error">Could not load this bill.</p> : null}

      {inv ? (
        <>
          <div className="portal-card portal-card-full">
            <div className="portal-detail-row">
              <span className="portal-detail-label">Status</span>
              <span className={`portal-badge portal-badge-${inv.status}`}>{inv.status}</span>
            </div>
            <div className="portal-detail-row">
              <span className="portal-detail-label">Period</span>
              <span>
                {new Date(inv.period_start).toLocaleDateString()} -{" "}
                {new Date(inv.period_end).toLocaleDateString()}
              </span>
            </div>
            <div className="portal-detail-row">
              <span className="portal-detail-label">Due date</span>
              <span>{new Date(inv.due_date).toLocaleDateString()}</span>
            </div>
            <div className="portal-detail-row">
              <span className="portal-detail-label">Total</span>
              <span>{fmtCents(inv.total_cents)}</span>
            </div>
            {inv.balance_cents > 0 ? (
              <div className="portal-detail-row">
                <span className="portal-detail-label">Balance due</span>
                <strong>{fmtCents(inv.balance_cents)}</strong>
              </div>
            ) : null}
          </div>

          {inv.line_items && inv.line_items.length > 0 ? (
            <div className="portal-card portal-card-full" style={{ marginTop: "1rem" }}>
              <h2 className="portal-section-title" style={{ marginTop: 0 }}>Line items</h2>
              <table className="portal-table">
                <thead>
                  <tr>
                    <th>Description</th>
                    <th>Qty</th>
                    <th>Unit price</th>
                    <th>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {inv.line_items.map((l) => (
                    <tr key={l.id}>
                      <td>{l.description}</td>
                      <td>{l.quantity}</td>
                      <td>{fmtCents(l.unit_price_cents)}</td>
                      <td>{fmtCents(l.total_cents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          {!["paid", "void", "written_off"].includes(inv.status) ? (
            <div style={{ marginTop: "1.5rem" }}>
              <button
                type="button"
                className="portal-btn portal-btn-primary portal-btn-lg"
                onClick={() => id && checkout.mutate(id)}
                disabled={checkout.isPending}
              >
                {checkout.isPending ? "Redirecting…" : `Pay now ${fmtCents(inv.balance_cents || inv.total_cents)}`}
              </button>
              {checkout.error ? (
                <p className="portal-error" style={{ marginTop: "0.5rem" }}>
                  Could not start checkout. Please try again.
                </p>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
