import { useState } from "react";
import { Link } from "react-router-dom";

import { useTickets } from "../api/hooks";
import type { Ticket, TicketPriority, TicketStatus } from "../api/types";

const PRIORITY_ORDER: TicketPriority[] = ["urgent", "high", "normal", "low"];
const STATUS_OPTIONS: TicketStatus[] = [
  "new",
  "assigned",
  "in_progress",
  "pending_customer",
  "resolved",
  "closed",
  "reopened",
];

export function TicketsList() {
  const [status, setStatus] = useState<string>("");
  const [priority, setPriority] = useState<string>("");
  const [type, setType] = useState<string>("");
  const [mine, setMine] = useState(false);

  const { data, isLoading, error } = useTickets({
    status: status || undefined,
    priority: priority || undefined,
    type: type || undefined,
    mine,
  });

  return (
    <div>
      <div className="page-header">
        <h1>Tickets</h1>
        <Link to="/tickets/new" className="primary-link">+ New ticket</Link>
      </div>

      <div className="filters">
        <label>
          <span className="field-label">Status</span>
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All open + closed</option>
            <option value="new">new</option>
            <option value="assigned">assigned</option>
            <option value="in_progress">in_progress</option>
            <option value="pending_customer">pending_customer</option>
            <option value="resolved">resolved</option>
            <option value="closed">closed</option>
            <option value="reopened">reopened</option>
          </select>
        </label>
        <label>
          <span className="field-label">Priority</span>
          <select value={priority} onChange={(e) => setPriority(e.target.value)}>
            <option value="">All</option>
            <option value="urgent">urgent</option>
            <option value="high">high</option>
            <option value="normal">normal</option>
            <option value="low">low</option>
          </select>
        </label>
        <label>
          <span className="field-label">Type</span>
          <select value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">All</option>
            <option value="support">support</option>
            <option value="billing_dispute">billing_dispute</option>
            <option value="outage">outage</option>
            <option value="install_request">install_request</option>
            <option value="equipment_swap">equipment_swap</option>
            <option value="cancellation_request">cancellation_request</option>
            <option value="change_request">change_request</option>
            <option value="internal">internal</option>
          </select>
        </label>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={mine}
            onChange={(e) => setMine(e.target.checked)}
          />
          Only mine
        </label>
      </div>

      {isLoading ? (
        <div>Loading…</div>
      ) : error ? (
        <ErrorBox error={error} />
      ) : (
        <TicketsTable rows={data?.data} />
      )}
    </div>
  );
}

function TicketsTable({ rows }: { rows: Ticket[] | undefined }) {
  if (!rows || rows.length === 0) {
    return <p className="muted">No tickets matching these filters.</p>;
  }
  return (
    <table className="data-table">
      <thead>
        <tr>
          <th>#</th>
          <th>Priority</th>
          <th>Status</th>
          <th>Type</th>
          <th>Subject</th>
          <th>Queue</th>
          <th>Opened</th>
          <th>SLA resolution</th>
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
            <td className="small">{t.type}</td>
            <td>{t.subject}</td>
            <td className="small mono">{t.assigned_queue ?? "—"}</td>
            <td className="small">{formatDate(t.opened_at)}</td>
            <td className="small">
              {t.resolved_at
                ? "—"
                : <SlaRemaining due={t.sla_resolution_due} status={t.status} />}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function SlaRemaining({ due, status }: { due: string; status: string }) {
  if (status === "resolved" || status === "closed") return <>—</>;
  const dueMs = new Date(due).getTime();
  const remaining = dueMs - Date.now();
  if (remaining < 0) {
    const hoursLate = Math.round(-remaining / 3600_000);
    return <span className="sla-breach">breached {hoursLate}h ago</span>;
  }
  const hours = Math.round(remaining / 3600_000);
  if (hours < 24) {
    return <span className="sla-soon">{hours}h left</span>;
  }
  const days = Math.round(hours / 24);
  return <span className="muted">{days}d left</span>;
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

// Sort util kept for future use (server orders by priority already).
export const _priorityOrder = PRIORITY_ORDER;
export const _statusOptions = STATUS_OPTIONS;
