import { Link, useParams } from "react-router-dom";

import {
  useAccount,
  useAccountDunning,
  useAccountInvoices,
  useAccountSubscriptions,
} from "../api/hooks";
import type {
  DunningRun,
  Invoice,
  SubscriptionListItem,
} from "../api/types";

export function AccountDetail() {
  const { id } = useParams<{ id: string }>();
  const account = useAccount(id);
  const subscriptions = useAccountSubscriptions(id);
  const invoices = useAccountInvoices(id);
  const dunning = useAccountDunning(id);

  if (account.isLoading) return <div>Loading account…</div>;
  if (account.error) return <ErrorBox error={account.error} />;
  if (!account.data) return <div>Not found</div>;

  const a = account.data.data;
  const primaryContact =
    a.contacts?.find((c) => c.is_primary) ?? a.contacts?.[0] ?? null;

  return (
    <div>
      <div className="page-header">
        <h1>
          <code>{a.account_number}</code>{" "}
          <span className={`badge badge-${a.status}`}>{a.status}</span>
        </h1>
        <Link to="/accounts" className="muted">← back to accounts</Link>
      </div>

      <div className="kv-grid">
        <KV label="Account type" value={a.account_type} />
        <KV label="Billing day" value={a.billing_day ?? "—"} />
        <KV label="Stripe customer" value={a.stripe_customer_id ?? "—"} mono />
        <KV
          label="Activated"
          value={a.activated_at ? formatDate(a.activated_at) : "—"}
        />
        <KV label="Created" value={formatDate(a.created_at)} />
        <KV label="Updated" value={formatDate(a.updated_at)} />
      </div>

      <h2>Primary contact</h2>
      {primaryContact ? (
        <div className="kv-grid">
          <KV label="Name" value={`${primaryContact.first_name} ${primaryContact.last_name}`} />
          <KV label="Email" value={primaryContact.email ?? "—"} />
        </div>
      ) : (
        <p className="muted">No contact on file.</p>
      )}

      <h2>Subscriptions</h2>
      <SubscriptionsTable
        rows={subscriptions.data?.data}
        loading={subscriptions.isLoading}
        error={subscriptions.error}
      />

      <h2>Invoices</h2>
      <InvoicesTable
        rows={invoices.data?.data}
        loading={invoices.isLoading}
        error={invoices.error}
      />

      <h2>Dunning history</h2>
      <DunningTable
        rows={dunning.data?.data}
        loading={dunning.isLoading}
        error={dunning.error}
      />
    </div>
  );
}

interface KVProps {
  label: string;
  value: React.ReactNode;
  mono?: boolean;
}

function KV({ label, value, mono }: KVProps) {
  return (
    <div className="kv">
      <span className="kv-label">{label}</span>
      <span className={`kv-value ${mono ? "mono small" : ""}`}>{value}</span>
    </div>
  );
}

function SubscriptionsTable({
  rows,
  loading,
  error,
}: {
  rows: SubscriptionListItem[] | undefined;
  loading: boolean;
  error: unknown;
}) {
  if (loading) return <div>Loading…</div>;
  if (error) return <ErrorBox error={error} />;
  if (!rows || rows.length === 0) return <p className="muted">No subscriptions.</p>;
  return (
    <table className="data-table">
      <thead>
        <tr>
          <th>Product</th>
          <th>Status</th>
          <th>Qty</th>
          <th>Price</th>
          <th>Started</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((s) => (
          <tr key={s.id}>
            <td>{s.product_name}</td>
            <td><span className={`badge badge-${s.status}`}>{s.status}</span></td>
            <td>{s.quantity}</td>
            <td>{formatCents(s.override_price_cents ?? s.price_cents)}</td>
            <td className="small">{s.started_at ? formatDate(s.started_at) : "—"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function InvoicesTable({
  rows,
  loading,
  error,
}: {
  rows: Invoice[] | undefined;
  loading: boolean;
  error: unknown;
}) {
  if (loading) return <div>Loading…</div>;
  if (error) return <ErrorBox error={error} />;
  if (!rows || rows.length === 0) return <p className="muted">No invoices.</p>;
  return (
    <table className="data-table">
      <thead>
        <tr>
          <th>Number</th>
          <th>Status</th>
          <th>Period</th>
          <th>Total</th>
          <th>Balance</th>
          <th>Due</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((i) => (
          <tr key={i.id}>
            <td className="mono small">{i.invoice_number}</td>
            <td><span className={`badge badge-${i.status}`}>{i.status}</span></td>
            <td className="small">{i.period_start} → {i.period_end}</td>
            <td>{formatCents(i.total_cents)}</td>
            <td>{formatCents(i.balance_cents)}</td>
            <td className="small">{i.due_date}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function DunningTable({
  rows,
  loading,
  error,
}: {
  rows: DunningRun[] | undefined;
  loading: boolean;
  error: unknown;
}) {
  if (loading) return <div>Loading…</div>;
  if (error) return <ErrorBox error={error} />;
  if (!rows || rows.length === 0)
    return <p className="muted">No dunning history.</p>;
  return (
    <table className="data-table">
      <thead>
        <tr>
          <th>Invoice</th>
          <th>Status</th>
          <th>Final stage</th>
          <th>Resolution</th>
          <th>Started</th>
          <th>Resolved</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id}>
            <td className="mono small">{r.invoice_id.slice(0, 8)}</td>
            <td><span className={`badge badge-${r.status}`}>{r.status}</span></td>
            <td>{r.current_stage}</td>
            <td>{r.resolution ?? "—"}</td>
            <td className="small">{formatDate(r.started_at)}</td>
            <td className="small">
              {r.resolved_at ? formatDate(r.resolved_at) : "—"}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ErrorBox({ error }: { error: unknown }) {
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

function formatCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}
