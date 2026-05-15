import { useState } from "react";
import { Link } from "react-router-dom";

import { useDispatchAssignments } from "../api/hooks";
import type { DispatchDetail } from "../api/types";

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

export function DispatchBoard() {
  const [date, setDate] = useState(todayISO());
  const [techFilter, setTechFilter] = useState("");

  const { data, isLoading, error } = useDispatchAssignments({
    date,
    technician_id: techFilter || undefined,
  });

  const assignments = data?.data ?? [];

  // Group by technician for column layout
  const techMap = new Map<string, { name: string; assignments: DispatchDetail[] }>();
  for (const a of assignments) {
    const key = a.technician_id;
    if (!techMap.has(key)) {
      techMap.set(key, { name: `${a.first_name} ${a.last_name}`, assignments: [] });
    }
    techMap.get(key)!.assignments.push(a);
  }

  return (
    <div>
      <div className="page-header">
        <h1>Dispatch Board</h1>
      </div>

      <div className="filters">
        <label>
          <span className="field-label">Date</span>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="filters-input" />
        </label>
        <label>
          <span className="field-label">Technician ID</span>
          <input
            type="text"
            value={techFilter}
            onChange={(e) => setTechFilter(e.target.value)}
            placeholder="UUID or blank for all"
            className="filters-input"
          />
        </label>
      </div>

      {isLoading ? (
        <div>Loading…</div>
      ) : error ? (
        <ErrorBox error={error} />
      ) : assignments.length === 0 ? (
        <p className="muted">No assignments on {date}.</p>
      ) : (
        <div className="dispatch-board">
          {Array.from(techMap.entries()).map(([techId, { name, assignments: techAssignments }]) => (
            <div key={techId} className="dispatch-board-column">
              <div className="dispatch-board-header">
                <Link to={`/technicians/${techId}`} className="row-link-anchor">
                  {name}
                </Link>
              </div>
              {techAssignments.map((a) => (
                <Link key={a.id} to={`/dispatch/${a.id}`} className="dispatch-board-card-link">
                  <div className={`dispatch-board-card dispatch-status-${a.status}`}>
                    <div className="dispatch-card-time">
                      {formatTime(a.scheduled_start)} - {formatTime(a.scheduled_end)}
                    </div>
                    <div className="dispatch-card-subject">{a.ticket_subject}</div>
                    <div>
                      <span className={`badge dispatch-status-${a.status}`}>{a.status}</span>
                      {" "}
                      <span className={`badge priority-${a.ticket_priority}`}>{a.ticket_priority}</span>
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return iso;
  }
}

function ErrorBox({ error }: { error: unknown }) {
  const msg = error instanceof Error ? error.message : String(error);
  return <div className="error-box">Failed to load: {msg}</div>;
}
