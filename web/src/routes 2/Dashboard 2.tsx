import { Link } from "react-router-dom";

import { useKpis, useWorkflowRuns } from "../api/hooks";

function fmt(cents: number): string {
  return `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
}

function pct(ratio: number): string {
  return `${(ratio * 100).toFixed(1)}%`;
}

export function Dashboard() {
  const kpis = useKpis();
  const billing = useWorkflowRuns("billing");
  const dunning = useWorkflowRuns("dunning");
  const provisioning = useWorkflowRuns("provisioning");

  const k = kpis.data?.data;

  return (
    <div>
      <h1>Dashboard</h1>
      <p className="muted">Quick view of in-flight work and recent activity.</p>

      <div className="kpi-card-strip">
        <KpiStrip
          title="MRR"
          value={k ? fmt(k.mrr) : kpis.isLoading ? "…" : "—"}
        />
        <KpiStrip
          title="Active Customers"
          value={k ? String(k.active_customers) : kpis.isLoading ? "…" : "—"}
        />
        <KpiStrip
          title="SLA Hit Rate"
          value={k ? pct(k.sla_hit_rate) : kpis.isLoading ? "…" : "—"}
        />
        <KpiStrip
          title="Dispatch Completion"
          value={k ? pct(k.dispatch_completion_rate) : kpis.isLoading ? "…" : "—"}
        />
      </div>

      <div className="card-grid">
        <DashCard
          title="Billing runs"
          count={billing.data?.count}
          loading={billing.isLoading}
          error={billing.error}
          to="/workflows/billing"
        />
        <DashCard
          title="Active dunning"
          count={
            dunning.data?.data.filter((r) => r.status === "running").length
          }
          loading={dunning.isLoading}
          error={dunning.error}
          to="/workflows/dunning"
        />
        <DashCard
          title="Provisioning in flight"
          count={
            provisioning.data?.data.filter((r) => r.status === "running").length
          }
          loading={provisioning.isLoading}
          error={provisioning.error}
          to="/workflows/provisioning"
        />
      </div>
    </div>
  );
}

interface KpiStripProps {
  title: string;
  value: string;
}

function KpiStrip({ title, value }: KpiStripProps) {
  return (
    <Link to="/analytics" className="kpi-card" style={{ textDecoration: "none" }}>
      <div className="kpi-title">{title}</div>
      <div className="kpi-value">{value}</div>
      <div className="small muted" style={{ marginTop: "0.25rem" }}>View details &rarr;</div>
    </Link>
  );
}

interface DashCardProps {
  title: string;
  count: number | undefined;
  loading: boolean;
  error: unknown;
  to: string;
}

function DashCard({ title, count, loading, error, to }: DashCardProps) {
  return (
    <Link to={to} className="dash-card">
      <div className="dash-card-title">{title}</div>
      <div className="dash-card-value">
        {loading ? "…" : error ? "—" : (count ?? 0)}
      </div>
    </Link>
  );
}
