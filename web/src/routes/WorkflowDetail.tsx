import { Link, useParams } from "react-router-dom";

import {
  useCancelDunning,
  useCancelProvisioning,
  useInvoice,
  useWorkflowRun,
  type WorkflowKind,
} from "../api/hooks";
import type {
  BillingRun,
  DunningRun,
  ProvisioningRun,
} from "../api/types";

const KINDS: WorkflowKind[] = ["billing", "dunning", "provisioning"];

export function WorkflowDetail() {
  const { kind, id } = useParams<{ kind: string; id: string }>();

  if (!kind || !KINDS.includes(kind as WorkflowKind)) {
    return <div>Unknown workflow kind: {kind}</div>;
  }

  const k = kind as WorkflowKind;
  return (
    <div>
      <Link to={`/workflows/${k}`} className="muted">← back to {k} runs</Link>
      {k === "billing" ? (
        <BillingDetail id={id} />
      ) : k === "dunning" ? (
        <DunningDetail id={id} />
      ) : (
        <ProvisioningDetail id={id} />
      )}
    </div>
  );
}

// ── billing ────────────────────────────────────────────────────────────

function BillingDetail({ id }: { id: string | undefined }) {
  const { data, isLoading, error } = useWorkflowRun("billing", id);
  if (isLoading) return <div>Loading…</div>;
  if (error) return <ErrorBox error={error} />;
  if (!data) return <div>Not found</div>;
  const r: BillingRun = data.data;

  return (
    <div>
      <h1>
        Billing run {r.run_date} (day {r.billing_day}){" "}
        <span className={`badge badge-${r.status}`}>{r.status}</span>
      </h1>

      <div className="kv-grid">
        <KV label="Workflow ID" value={r.workflow_id ?? "—"} mono />
        <KV label="Accounts billed" value={r.accounts_billed} />
        <KV label="Invoices created" value={r.invoices_created} />
        <KV label="Total charged" value={formatCents(r.total_charged_cents)} />
        <KV label="Succeeded" value={r.charges_succeeded} />
        <KV label="Failed" value={r.charges_failed} />
        <KV label="Started" value={formatDate(r.started_at)} />
        <KV
          label="Completed"
          value={r.completed_at ? formatDate(r.completed_at) : "—"}
        />
      </div>

      {r.error_message ? (
        <div className="error-box">{r.error_message}</div>
      ) : null}
    </div>
  );
}

// ── dunning ────────────────────────────────────────────────────────────

const DUNNING_STAGES = [
  "started",
  "reminder_sent",
  "notice_sent",
  "service_suspended",
  "account_cancelled",
] as const;

function DunningDetail({ id }: { id: string | undefined }) {
  const { data, isLoading, error } = useWorkflowRun("dunning", id);
  const invoice = useInvoice(data?.data.invoice_id);
  const cancel = useCancelDunning();

  if (isLoading) return <div>Loading…</div>;
  if (error) return <ErrorBox error={error} />;
  if (!data) return <div>Not found</div>;
  const r: DunningRun = data.data;

  return (
    <div>
      <h1>
        Dunning run{" "}
        <span className={`badge badge-${r.status}`}>{r.status}</span>
        {r.resolution ? (
          <span className={`badge badge-${r.resolution}`} style={{ marginLeft: "0.5rem" }}>
            {r.resolution}
          </span>
        ) : null}
      </h1>

      {r.status === "running" && id ? (
        <div className="account-actions">
          <button
            type="button"
            className="danger"
            disabled={cancel.isPending}
            onClick={() => {
              const reason = window.prompt("Reason for cancelling this dunning?") ?? undefined;
              if (window.confirm("Terminate this running dunning workflow? The chain will stop where it is.")) {
                cancel.mutate({ runId: id, reason });
              }
            }}
          >
            {cancel.isPending ? "Cancelling…" : "Cancel workflow"}
          </button>
          {cancel.error ? (
            <span className="error-box">
              {cancel.error instanceof Error ? cancel.error.message : "Cancel failed"}
            </span>
          ) : null}
        </div>
      ) : null}

      <div className="kv-grid">
        <KV
          label="Account"
          value={<Link to={`/accounts/${r.account_id}`} className="mono small">{r.account_id.slice(0, 8)}…</Link>}
        />
        <KV
          label="Invoice"
          value={
            invoice.data?.data ? (
              <span className="mono small">{invoice.data.data.invoice_number}</span>
            ) : (
              <span className="mono small">{r.invoice_id.slice(0, 8)}…</span>
            )
          }
        />
        <KV label="Workflow ID" value={r.workflow_id} mono />
        <KV label="Started" value={formatDate(r.started_at)} />
        <KV
          label="Resolved"
          value={r.resolved_at ? formatDate(r.resolved_at) : "—"}
        />
      </div>

      <h2>Stage progression</h2>
      <StageTimeline
        stages={DUNNING_STAGES as unknown as string[]}
        current={r.current_stage}
        terminal={r.status === "completed"}
      />

      {invoice.data?.data ? (
        <>
          <h2>Linked invoice</h2>
          <div className="kv-grid">
            <KV label="Number" value={invoice.data.data.invoice_number} mono />
            <KV
              label="Status"
              value={<span className={`badge badge-${invoice.data.data.status}`}>{invoice.data.data.status}</span>}
            />
            <KV label="Total" value={formatCents(invoice.data.data.total_cents)} />
            <KV
              label="Balance"
              value={formatCents(invoice.data.data.balance_cents)}
            />
            <KV label="Due date" value={invoice.data.data.due_date} />
            <KV
              label="Paid at"
              value={invoice.data.data.paid_at ? formatDate(invoice.data.data.paid_at) : "—"}
            />
          </div>
        </>
      ) : null}
    </div>
  );
}

// ── provisioning ───────────────────────────────────────────────────────

const PROVISIONING_STAGES = [
  "created",
  "awaiting_calix",
  "calix_active",
  "welcomed",
  "active",
] as const;

function ProvisioningDetail({ id }: { id: string | undefined }) {
  const { data, isLoading, error } = useWorkflowRun("provisioning", id);
  const cancel = useCancelProvisioning();

  if (isLoading) return <div>Loading…</div>;
  if (error) return <ErrorBox error={error} />;
  if (!data) return <div>Not found</div>;
  const r: ProvisioningRun = data.data;

  return (
    <div>
      <h1>
        Provisioning run{" "}
        <span className={`badge badge-${r.status}`}>{r.status}</span>
        {r.resolution ? (
          <span className={`badge badge-${r.resolution}`} style={{ marginLeft: "0.5rem" }}>
            {r.resolution}
          </span>
        ) : null}
      </h1>

      {r.status === "running" && id ? (
        <div className="account-actions">
          <button
            type="button"
            className="danger"
            disabled={cancel.isPending}
            onClick={() => {
              const reason = window.prompt("Reason for cancelling this provisioning?") ?? undefined;
              if (window.confirm("Cancel this provisioning workflow? The account will stay in 'lead' status; operator must follow up.")) {
                cancel.mutate({ runId: id, reason });
              }
            }}
          >
            {cancel.isPending ? "Cancelling…" : "Cancel workflow"}
          </button>
          {cancel.error ? (
            <span className="error-box">
              {cancel.error instanceof Error ? cancel.error.message : "Cancel failed"}
            </span>
          ) : null}
        </div>
      ) : null}

      <div className="kv-grid">
        <KV
          label="Account"
          value={
            <Link to={`/accounts/${r.account_id}`} className="mono small">
              {r.account_id.slice(0, 8)}…
            </Link>
          }
        />
        <KV label="Workflow ID" value={r.workflow_id} mono />
        <KV label="Calix job" value={r.calix_job_id ?? "—"} mono />
        <KV label="Started" value={formatDate(r.started_at)} />
        <KV
          label="Resolved"
          value={r.resolved_at ? formatDate(r.resolved_at) : "—"}
        />
      </div>

      <h2>Stage progression</h2>
      <StageTimeline
        stages={PROVISIONING_STAGES as unknown as string[]}
        current={r.current_stage}
        terminal={r.status === "completed"}
      />
    </div>
  );
}

// ── shared bits ────────────────────────────────────────────────────────

function StageTimeline({
  stages,
  current,
  terminal,
}: {
  stages: string[];
  current: string;
  terminal: boolean;
}) {
  const currentIdx = stages.indexOf(current);
  return (
    <ol className="stage-timeline">
      {stages.map((s, i) => {
        const reached = i <= currentIdx;
        const isCurrent = i === currentIdx && !terminal;
        return (
          <li
            key={s}
            className={`stage ${reached ? "stage-reached" : ""} ${
              isCurrent ? "stage-current" : ""
            }`}
          >
            <span className="stage-dot" />
            <span className="stage-label">{s.replace(/_/g, " ")}</span>
          </li>
        );
      })}
    </ol>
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
