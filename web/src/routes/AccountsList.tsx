import { Link } from "react-router-dom";

import { useAccounts } from "../api/hooks";

export function AccountsList() {
  const { data, isLoading, error } = useAccounts({ limit: 100 });

  if (isLoading) return <div>Loading accounts…</div>;
  if (error) return <ErrorMessage error={error} />;

  const rows = data?.data ?? [];

  return (
    <div>
      <h1>Accounts</h1>
      <p className="muted">
        {rows.length} account{rows.length === 1 ? "" : "s"}
      </p>

      <table className="data-table">
        <thead>
          <tr>
            <th>Account #</th>
            <th>Status</th>
            <th>Type</th>
            <th>Billing day</th>
            <th>Stripe customer</th>
            <th>Created</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={6} className="muted center">
                No accounts yet. <a href="/orders/new">Place an order</a> to create one.
              </td>
            </tr>
          ) : (
            rows.map((a) => (
              <tr key={a.id} className="row-link">
                <td>
                  <Link to={`/accounts/${a.id}`} className="row-link-anchor">
                    <code>{a.account_number}</code>
                  </Link>
                </td>
                <td><StatusBadge status={a.status} /></td>
                <td>{a.account_type}</td>
                <td>{a.billing_day ?? "—"}</td>
                <td className="mono small">{a.stripe_customer_id ?? "—"}</td>
                <td className="small">{formatDate(a.created_at)}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  return <span className={`badge badge-${status}`}>{status}</span>;
}

function ErrorMessage({ error }: { error: unknown }) {
  const msg = error instanceof Error ? error.message : String(error);
  return <div className="error-box">Failed to load: {msg}</div>;
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}
