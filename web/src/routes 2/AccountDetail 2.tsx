import { Link, useParams } from "react-router-dom";

import {
  useAccount,
  useAccountActivity,
  useAccountCredits,
  useAccountDunning,
  useAccountInvoices,
  useAccountPaymentMethods,
  useAccountProvisioning,
  useAccountSubscriptions,
  useAccountTickets,
  useAttachPaymentMethod,
  useCancelAccount,
  useCancelSubscription,
  useIssueAccountCredit,
  useMarkInvoicePaid,
  useReactivateAccount,
  useRefundInvoice,
  useSuspendAccount,
} from "../api/hooks";
import { useState } from "react";
import type {
  AccountCredit,
  ActivityEvent,
  DunningRun,
  Invoice,
  PaymentMethod,
  ProvisioningRun,
  SubscriptionListItem,
  Ticket,
} from "../api/types";

export function AccountDetail() {
  const { id } = useParams<{ id: string }>();
  const account = useAccount(id);
  const subscriptions = useAccountSubscriptions(id);
  const invoices = useAccountInvoices(id);
  const dunning = useAccountDunning(id);
  const provisioning = useAccountProvisioning(id);
  const credits = useAccountCredits(id);
  const paymentMethods = useAccountPaymentMethods(id);
  const activity = useAccountActivity(id);
  const tickets = useAccountTickets(id);
  const markPaid = useMarkInvoicePaid();
  const refund = useRefundInvoice();
  const cancelSub = useCancelSubscription();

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

      <AccountActions accountId={a.id} status={a.status} />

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
        onCancel={(subId) => {
          if (!id) return;
          if (window.confirm("Cancel this subscription? A prorated credit for the unused portion will be queued for the next invoice.")) {
            cancelSub.mutate({ subscriptionId: subId, accountId: id });
          }
        }}
        cancelPending={cancelSub.isPending}
      />

      <h2>Payment methods</h2>
      <PaymentMethodsPanel
        accountId={a.id}
        rows={paymentMethods.data?.data}
        loading={paymentMethods.isLoading}
        error={paymentMethods.error}
      />

      <h2>Account credits</h2>
      <CreditsPanel
        accountId={a.id}
        rows={credits.data?.data}
        loading={credits.isLoading}
        error={credits.error}
      />

      <h2>Invoices</h2>
      <InvoicesTable
        rows={invoices.data?.data}
        loading={invoices.isLoading}
        error={invoices.error}
        onMarkPaid={(invoiceId) =>
          markPaid.mutate({ invoiceId, body: { method: "manual" } })
        }
        onRefund={(invoiceId) => {
          const reason = window.prompt("Refund reason (optional)") ?? undefined;
          if (window.confirm("Issue a full refund to the customer's card via Stripe?")) {
            refund.mutate({ invoiceId, body: { reason } });
          }
        }}
        markPaidPending={markPaid.isPending}
        refundPending={refund.isPending}
      />

      <h2>Provisioning history</h2>
      <ProvisioningTable
        rows={provisioning.data?.data}
        loading={provisioning.isLoading}
        error={provisioning.error}
      />

      <h2>Dunning history</h2>
      <DunningTable
        rows={dunning.data?.data}
        loading={dunning.isLoading}
        error={dunning.error}
      />

      <h2>Tickets</h2>
      <TicketsForAccount
        accountId={a.id}
        rows={tickets.data?.data}
        loading={tickets.isLoading}
        error={tickets.error}
      />

      <h2>Activity log</h2>
      <ActivityTable
        rows={activity.data?.data}
        loading={activity.isLoading}
        error={activity.error}
      />
    </div>
  );
}

function TicketsForAccount({
  accountId,
  rows,
  loading,
  error,
}: {
  accountId: string;
  rows: Ticket[] | undefined;
  loading: boolean;
  error: unknown;
}) {
  if (loading) return <div>Loading…</div>;
  if (error) return <ErrorBox error={error} />;
  return (
    <div>
      <div className="account-actions" style={{ margin: "0 0 0.75rem" }}>
        <Link
          to={`/tickets/new?account_id=${accountId}`}
          className="secondary"
          style={{ textDecoration: "none", display: "inline-block", padding: "0.4rem 0.85rem" }}
        >
          + New ticket for this account
        </Link>
      </div>
      {!rows || rows.length === 0 ? (
        <p className="muted">No tickets for this account.</p>
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Priority</th>
              <th>Status</th>
              <th>Subject</th>
              <th>Opened</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.id} className="row-link">
                <td className="mono small">
                  <Link to={`/tickets/${t.id}`} className="row-link-anchor">
                    {t.ticket_number}
                  </Link>
                </td>
                <td>
                  <span className={`badge priority-${t.priority}`}>{t.priority}</span>
                </td>
                <td>
                  <span className={`badge badge-${t.status}`}>{t.status}</span>
                </td>
                <td>{t.subject}</td>
                <td className="small">{formatDate(t.opened_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function ActivityTable({
  rows,
  loading,
  error,
}: {
  rows: ActivityEvent[] | undefined;
  loading: boolean;
  error: unknown;
}) {
  if (loading) return <div>Loading…</div>;
  if (error) return <ErrorBox error={error} />;
  if (!rows || rows.length === 0) return <p className="muted">No recorded activity.</p>;
  return (
    <table className="data-table">
      <thead>
        <tr>
          <th>When</th>
          <th>Actor</th>
          <th>Action</th>
          <th>Entity</th>
          <th>Details</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((a) => (
          <tr key={a.id}>
            <td className="small">{formatDate(a.created_at)}</td>
            <td className="small">{a.actor}</td>
            <td><code>{a.action}</code></td>
            <td className="small">
              {a.entity_type}
              {a.entity_id ? ` / ${a.entity_id.slice(0, 8)}` : ""}
            </td>
            <td className="mono small">
              {a.details ? JSON.stringify(a.details) : "—"}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function AccountActions({
  accountId,
  status,
}: {
  accountId: string;
  status: string;
}) {
  const suspend = useSuspendAccount();
  const reactivate = useReactivateAccount();
  const cancel = useCancelAccount();

  // Terminal -- nothing to do.
  if (status === "cancelled") return null;

  const onSuspend = () => {
    const reason = window.prompt("Reason for suspension (optional)") ?? undefined;
    if (window.confirm("Suspend this account? Active subscriptions will be suspended too.")) {
      suspend.mutate({ id: accountId, reason });
    }
  };
  const onReactivate = () => {
    if (window.confirm("Reactivate this account? Suspended subscriptions will be set back to active.")) {
      reactivate.mutate({ id: accountId });
    }
  };
  const onCancel = () => {
    const reason = window.prompt("Reason for cancellation (optional)") ?? undefined;
    if (
      window.confirm(
        "Cancel this account? This will cancel ALL subscriptions and cannot be undone via this UI.",
      )
    ) {
      cancel.mutate({ id: accountId, reason });
    }
  };

  return (
    <div className="account-actions">
      {status === "active" ? (
        <button
          type="button"
          className="secondary"
          onClick={onSuspend}
          disabled={suspend.isPending}
        >
          {suspend.isPending ? "Suspending…" : "Suspend"}
        </button>
      ) : null}
      {status === "suspended" ? (
        <button
          type="button"
          className="secondary"
          onClick={onReactivate}
          disabled={reactivate.isPending}
        >
          {reactivate.isPending ? "Reactivating…" : "Reactivate"}
        </button>
      ) : null}
      <button
        type="button"
        className="danger"
        onClick={onCancel}
        disabled={cancel.isPending}
      >
        {cancel.isPending ? "Cancelling…" : "Cancel account"}
      </button>
      {(suspend.error || reactivate.error || cancel.error) ? (
        <div className="error-box">
          {(suspend.error || reactivate.error || cancel.error) instanceof Error
            ? ((suspend.error || reactivate.error || cancel.error) as Error).message
            : "Action failed"}
        </div>
      ) : null}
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
  onCancel,
  cancelPending,
}: {
  rows: SubscriptionListItem[] | undefined;
  loading: boolean;
  error: unknown;
  onCancel: (subscriptionId: string) => void;
  cancelPending: boolean;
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
          <th />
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
            <td>
              {s.status === "active" ? (
                <button
                  type="button"
                  className="small-btn"
                  disabled={cancelPending}
                  onClick={() => onCancel(s.id)}
                >
                  Cancel
                </button>
              ) : null}
            </td>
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
  onMarkPaid,
  onRefund,
  markPaidPending,
  refundPending,
}: {
  rows: Invoice[] | undefined;
  loading: boolean;
  error: unknown;
  onMarkPaid: (invoiceId: string) => void;
  onRefund: (invoiceId: string) => void;
  markPaidPending: boolean;
  refundPending: boolean;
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
          <th />
        </tr>
      </thead>
      <tbody>
        {rows.map((i) => {
          const payable = i.status === "issued" || i.status === "overdue" || i.status === "partial";
          const refundable = i.status === "paid";
          return (
            <tr key={i.id}>
              <td className="mono small">{i.invoice_number}</td>
              <td><span className={`badge badge-${i.status}`}>{i.status}</span></td>
              <td className="small">{i.period_start} → {i.period_end}</td>
              <td>{formatCents(i.total_cents)}</td>
              <td>{formatCents(i.balance_cents)}</td>
              <td className="small">{i.due_date}</td>
              <td className="actions-cell">
                {payable ? (
                  <button
                    type="button"
                    className="small-btn"
                    disabled={markPaidPending}
                    onClick={() => {
                      if (window.confirm(`Mark invoice ${i.invoice_number} as paid (manual / non-Stripe)?`)) {
                        onMarkPaid(i.id);
                      }
                    }}
                  >
                    Mark paid
                  </button>
                ) : null}
                {refundable ? (
                  <button
                    type="button"
                    className="small-btn"
                    disabled={refundPending}
                    onClick={() => onRefund(i.id)}
                  >
                    Refund
                  </button>
                ) : null}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function PaymentMethodsPanel({
  accountId,
  rows,
  loading,
  error,
}: {
  accountId: string;
  rows: PaymentMethod[] | undefined;
  loading: boolean;
  error: unknown;
}) {
  const attach = useAttachPaymentMethod();
  const [pmInput, setPmInput] = useState("");

  const onAttach = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = pmInput.trim();
    if (!trimmed.startsWith("pm_")) {
      window.alert("Stripe PaymentMethod IDs start with 'pm_'");
      return;
    }
    attach.mutate(
      { accountId, paymentMethodId: trimmed },
      { onSuccess: () => setPmInput("") },
    );
  };

  return (
    <div>
      {loading ? <div>Loading…</div> : error ? <ErrorBox error={error} /> : null}
      {rows && rows.length > 0 ? (
        <table className="data-table">
          <thead>
            <tr>
              <th>Brand</th>
              <th>Last 4</th>
              <th>Expires</th>
              <th className="mono small">Stripe ID</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((pm) => (
              <tr key={pm.id}>
                <td>{pm.brand ?? "—"}</td>
                <td className="mono">{pm.last4 ?? "—"}</td>
                <td className="small">
                  {pm.exp_month && pm.exp_year
                    ? `${String(pm.exp_month).padStart(2, "0")}/${pm.exp_year}`
                    : "—"}
                </td>
                <td className="mono small">{pm.id}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : !loading && !error ? (
        <p className="muted">No payment methods on file.</p>
      ) : null}

      <form onSubmit={onAttach} className="inline-form">
        <input
          value={pmInput}
          onChange={(e) => setPmInput(e.target.value)}
          placeholder="Attach pm_..."
        />
        <button type="submit" className="secondary" disabled={attach.isPending}>
          {attach.isPending ? "Attaching…" : "Attach"}
        </button>
      </form>
      {attach.error ? (
        <div className="error-box">
          {attach.error instanceof Error ? attach.error.message : "Attach failed"}
        </div>
      ) : null}
      <p className="muted small">
        In production this comes from Stripe Elements card-collection
        widget. For now, paste a `pm_...` ID you got from Stripe directly
        (test mode: e.g. <code>pm_card_visa</code>).
      </p>
    </div>
  );
}

function CreditsPanel({
  accountId,
  rows,
  loading,
  error,
}: {
  accountId: string;
  rows: AccountCredit[] | undefined;
  loading: boolean;
  error: unknown;
}) {
  const issue = useIssueAccountCredit();
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState<"manual" | "goodwill">("goodwill");
  const [description, setDescription] = useState("");

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cents = Math.round(parseFloat(amount) * 100);
    if (!Number.isFinite(cents) || cents <= 0) {
      window.alert("Enter a positive amount");
      return;
    }
    issue.mutate(
      {
        accountId,
        body: { amount_cents: cents, reason, description: description || undefined },
      },
      {
        onSuccess: () => {
          setAmount("");
          setDescription("");
        },
      },
    );
  };

  return (
    <div>
      {loading ? <div>Loading…</div> : error ? <ErrorBox error={error} /> : null}
      {rows && rows.length > 0 ? (
        <table className="data-table">
          <thead>
            <tr>
              <th>Amount</th>
              <th>Status</th>
              <th>Reason</th>
              <th>Description</th>
              <th>Applied to</th>
              <th>Created</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id}>
                <td>{formatCents(c.amount_cents)}</td>
                <td><span className={`badge badge-${c.status}`}>{c.status}</span></td>
                <td>{c.reason}</td>
                <td className="small">{c.description ?? "—"}</td>
                <td className="mono small">
                  {c.applied_to_invoice_id ? c.applied_to_invoice_id.slice(0, 8) : "—"}
                </td>
                <td className="small">{formatDate(c.created_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : !loading && !error ? (
        <p className="muted">No credits.</p>
      ) : null}

      <form onSubmit={onSubmit} className="inline-form">
        <input
          type="number"
          step="0.01"
          min="0"
          placeholder="Amount (e.g. 25.00)"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
        <select value={reason} onChange={(e) => setReason(e.target.value as typeof reason)}>
          <option value="goodwill">Goodwill</option>
          <option value="manual">Manual adjustment</option>
        </select>
        <input
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Description (shown on next invoice)"
        />
        <button type="submit" className="secondary" disabled={issue.isPending}>
          {issue.isPending ? "Issuing…" : "Issue credit"}
        </button>
      </form>
      {issue.error ? (
        <div className="error-box">
          {issue.error instanceof Error ? issue.error.message : "Credit failed"}
        </div>
      ) : null}
    </div>
  );
}

function ProvisioningTable({
  rows,
  loading,
  error,
}: {
  rows: ProvisioningRun[] | undefined;
  loading: boolean;
  error: unknown;
}) {
  if (loading) return <div>Loading…</div>;
  if (error) return <ErrorBox error={error} />;
  if (!rows || rows.length === 0) return <p className="muted">No provisioning history.</p>;
  return (
    <table className="data-table">
      <thead>
        <tr>
          <th>Stage</th>
          <th>Status</th>
          <th>Resolution</th>
          <th>Calix job</th>
          <th>Started</th>
          <th>Resolved</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id}>
            <td>
              <Link to={`/workflows/provisioning/${r.id}`} className="row-link-anchor">
                {r.current_stage}
              </Link>
            </td>
            <td><span className={`badge badge-${r.status}`}>{r.status}</span></td>
            <td>{r.resolution ?? "—"}</td>
            <td className="mono small">{r.calix_job_id ?? "—"}</td>
            <td className="small">{formatDate(r.started_at)}</td>
            <td className="small">{r.resolved_at ? formatDate(r.resolved_at) : "—"}</td>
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
