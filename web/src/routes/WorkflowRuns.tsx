import { NavLink, useParams } from "react-router-dom";

import { useWorkflowRuns, type WorkflowKind } from "../api/hooks";
import type { BillingRun, DunningRun, ProvisioningRun } from "../api/types";

const KINDS: WorkflowKind[] = ["provisioning", "dunning", "billing"];

export function WorkflowRuns() {
  const params = useParams<{ kind: string }>();
  const kind = (KINDS.includes(params.kind as WorkflowKind)
    ? params.kind
    : "provisioning") as WorkflowKind;

  return (
    <div>
      <h1>Workflow Runs</h1>

      <div className="tabs">
        {KINDS.map((k) => (
          <NavLink
            key={k}
            to={`/workflows/${k}`}
            className={({ isActive }) => `tab ${isActive ? "tab-active" : ""}`}
          >
            {k}
          </NavLink>
        ))}
      </div>

      {kind === "billing" ? (
        <BillingRunsTable />
      ) : kind === "dunning" ? (
        <DunningRunsTable />
      ) : (
        <ProvisioningRunsTable />
      )}
    </div>
  );
}

function BillingRunsTable() {
  const { data, isLoading, error } = useWorkflowRuns("billing");
  if (isLoading) return <div>Loading…</div>;
  if (error) return <ErrorBox error={error} />;
  const rows = data?.data ?? [];

  return (
    <table className="data-table">
      <thead>
        <tr>
          <th>Run date</th>
          <th>Day</th>
          <th>Status</th>
          <th>Accounts</th>
          <th>Invoices</th>
          <th>Charged</th>
          <th>Started</th>
        </tr>
      </thead>
      <tbody>
        {rows.length === 0 ? <Empty cols={7} kind="billing" /> : rows.map((r: BillingRun) => (
          <tr key={r.id} className="row-link">
            <td>
              <NavLink to={`/workflows/billing/${r.id}`} className="row-link-anchor">
                {r.run_date}
              </NavLink>
            </td>
            <td>{r.billing_day}</td>
            <td><span className={`badge badge-${r.status}`}>{r.status}</span></td>
            <td>{r.accounts_billed}</td>
            <td>{r.invoices_created}</td>
            <td>${(r.total_charged_cents / 100).toFixed(2)}</td>
            <td className="small">{formatDate(r.started_at)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function DunningRunsTable() {
  const { data, isLoading, error } = useWorkflowRuns("dunning");
  if (isLoading) return <div>Loading…</div>;
  if (error) return <ErrorBox error={error} />;
  const rows = data?.data ?? [];

  return (
    <table className="data-table">
      <thead>
        <tr>
          <th>Invoice</th>
          <th>Status</th>
          <th>Stage</th>
          <th>Resolution</th>
          <th>Started</th>
          <th>Resolved</th>
        </tr>
      </thead>
      <tbody>
        {rows.length === 0 ? <Empty cols={6} kind="dunning" /> : rows.map((r: DunningRun) => (
          <tr key={r.id} className="row-link">
            <td>
              <NavLink to={`/workflows/dunning/${r.id}`} className="row-link-anchor mono small">
                {r.invoice_id.slice(0, 8)}
              </NavLink>
            </td>
            <td><span className={`badge badge-${r.status}`}>{r.status}</span></td>
            <td>{r.current_stage}</td>
            <td>{r.resolution ?? "—"}</td>
            <td className="small">{formatDate(r.started_at)}</td>
            <td className="small">{r.resolved_at ? formatDate(r.resolved_at) : "—"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ProvisioningRunsTable() {
  const { data, isLoading, error } = useWorkflowRuns("provisioning");
  if (isLoading) return <div>Loading…</div>;
  if (error) return <ErrorBox error={error} />;
  const rows = data?.data ?? [];

  return (
    <table className="data-table">
      <thead>
        <tr>
          <th>Account</th>
          <th>Status</th>
          <th>Stage</th>
          <th>Calix job</th>
          <th>Resolution</th>
          <th>Started</th>
        </tr>
      </thead>
      <tbody>
        {rows.length === 0 ? <Empty cols={6} kind="provisioning" /> : rows.map((r: ProvisioningRun) => (
          <tr key={r.id} className="row-link">
            <td>
              <NavLink to={`/workflows/provisioning/${r.id}`} className="row-link-anchor mono small">
                {r.account_id.slice(0, 8)}
              </NavLink>
            </td>
            <td><span className={`badge badge-${r.status}`}>{r.status}</span></td>
            <td>{r.current_stage}</td>
            <td className="mono small">{r.calix_job_id ?? "—"}</td>
            <td>{r.resolution ?? "—"}</td>
            <td className="small">{formatDate(r.started_at)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Empty({ cols, kind }: { cols: number; kind: string }) {
  return (
    <tr>
      <td colSpan={cols} className="muted center">No {kind} runs yet.</td>
    </tr>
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
