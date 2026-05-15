import { useCustomerSubscriptions } from "../api/hooks";

function fmtCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

function periodLabel(p: string): string {
  return { monthly: "/mo", annual: "/yr", one_time: "" }[p] ?? "";
}

export function SubscriptionsScreen() {
  const subs = useCustomerSubscriptions();

  return (
    <div className="portal-page">
      <h1 className="portal-page-title">Your services</h1>

      {subs.isLoading ? <p>Loading…</p> : null}

      {subs.data && subs.data.count === 0 ? (
        <p className="portal-muted">No active services found.</p>
      ) : null}

      <div className="portal-list">
        {subs.data?.data.map((s) => (
          <div key={s.id} className="portal-list-item">
            <div className="portal-list-item-main">
              <span className="portal-list-item-title">{s.product_name}</span>
              <span className="portal-badge portal-badge-active">Active</span>
            </div>
            <div className="portal-list-item-meta">
              {s.started_at ? (
                <span>Since {new Date(s.started_at).toLocaleDateString()}</span>
              ) : null}
              <span className="portal-list-item-amount">
                {fmtCents(s.price_cents)}{periodLabel(s.billing_period)}
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
