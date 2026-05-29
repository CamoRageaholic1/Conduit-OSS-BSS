import { Link } from "react-router-dom";
import { useReportsIndex } from "../api/hooks";

export function Reports() {
  const { data, isLoading, error } = useReportsIndex();

  if (isLoading) return <div className="page-content"><p className="muted">Loading...</p></div>;
  if (error) return <div className="page-content"><p className="error-text">Failed to load reports.</p></div>;

  const reports = data?.data ?? [];

  return (
    <div className="page-content">
      <div className="page-header">
        <h1 className="page-title">Reports</h1>
        <p className="muted">Downloadable point-in-time snapshots for accounting and management.</p>
      </div>

      <div className="card-grid">
        {reports.map((r) => (
          <Link key={r.name} to={`/reports/${r.name}`} className="card card-link">
            <div className="card-title">{formatReportName(r.name)}</div>
            <div className="card-body muted">{r.description}</div>
            <div className="card-footer small muted">
              Parameters: {r.parameters.join(", ")}
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}

function formatReportName(name: string): string {
  return name
    .split("-")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}
