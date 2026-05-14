import { Link } from "react-router-dom";

import { useWorkflowRuns } from "../api/hooks";

export function Dashboard() {
  const billing = useWorkflowRuns("billing");
  const dunning = useWorkflowRuns("dunning");
  const provisioning = useWorkflowRuns("provisioning");

  return (
    <div>
      <h1>Dashboard</h1>
      <p className="muted">Quick view of in-flight work and recent activity.</p>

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
