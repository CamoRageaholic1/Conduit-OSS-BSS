import { useState } from "react";
import { Link } from "react-router-dom";

import { useIncidents } from "../api/hooks";
import type { Incident, TicketStatus } from "../api/types";

const STATUS_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "", label: "Open (default)" },
  { value: "new", label: "new" },
  { value: "assigned", label: "assigned" },
  { value: "in_progress", label: "in_progress" },
  { value: "pending_customer", label: "pending_customer" },
  { value: "resolved", label: "resolved" },
  { value: "closed", label: "closed" },
  { value: "reopened", label: "reopened" },
];

export function IncidentsList() {
  const [status, setStatus] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const { data, isLoading, error } = useIncidents({
    status: status || undefined,
    from: from || undefined,
    to: to || undefined,
  });

  return (
    <div>
      <div className="page-header">
        <h1>Incidents</h1>
        <Link to="/incidents/new" className="primary-link">+ New incident</Link>
      </div>

      <div className="filters">
        <label>
          <span className="field-label">Status</span>
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            {STATUS_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
        </label>
        <label>
          <span className="field-label">From</span>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          <span className="field-label">To</span>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
      </div>

      {isLoading ? (
        <div>Loading…</div>
      ) : error ? (
        <ErrorBox error={error} />
      ) : (
        <IncidentsTable rows={data?.data} />
      )}
    </div>
  );
}

function IncidentsTable({ rows }: { rows: Incident[] | undefined }) {
  if (!rows || rows.length === 0) {
    return <p className="muted">No incidents matching these filters.</p>;
  }
  return (
    <table className="data-table incident-child-table">
      <thead>
        <tr>
          <th>#</th>
          <th>Priority</th>
          <th>Status</th>
          <th>Subject</th>
          <th>Opened</th>
          <th>Affected</th>
          <th>Children</th>
          <th></th>
        </tr>
      </thead>
      <tbody>
        {rows.map((inc) => (
          <tr key={inc.id} className="row-link">
            <td className="mono small">
              <Link to={`/incidents/${inc.id}`} className="row-link-anchor">
                {inc.ticket_number}
              </Link>
            </td>
            <td>
              <span className={`badge priority-${inc.priority}`}>{inc.priority}</span>
            </td>
            <td>
              <span className={`badge incident-status-active badge-${inc.status}`}>{inc.status}</span>
            </td>
            <td>{inc.subject}</td>
            <td className="small">{formatDate(inc.opened_at)}</td>
            <td className="small">{inc.affected_account_count} accts</td>
            <td className="small">{inc.child_count}</td>
            <td>
              <Link to={`/incidents/${inc.id}`} className="small">View</Link>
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

// Exported for testing
export type { TicketStatus };
