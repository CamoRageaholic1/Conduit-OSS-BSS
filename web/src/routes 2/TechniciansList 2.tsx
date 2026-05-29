import { useState } from "react";
import { Link } from "react-router-dom";

import { useTechnicians } from "../api/hooks";
import type { Technician } from "../api/types";

export function TechniciansList() {
  const [status, setStatus] = useState("");
  const [skill, setSkill] = useState("");

  const { data, isLoading, error } = useTechnicians({
    status: status || undefined,
    skill: skill || undefined,
  });

  return (
    <div>
      <div className="page-header">
        <h1>Technicians</h1>
        <Link to="/technicians/new" className="primary-link">+ New technician</Link>
      </div>

      <div className="filters">
        <label>
          <span className="field-label">Status</span>
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All</option>
            <option value="active">active</option>
            <option value="on_leave">on_leave</option>
            <option value="inactive">inactive</option>
          </select>
        </label>
        <label>
          <span className="field-label">Skill</span>
          <input
            type="text"
            placeholder="e.g. fiber_splice"
            value={skill}
            onChange={(e) => setSkill(e.target.value)}
            className="filters-input"
          />
        </label>
      </div>

      {isLoading ? (
        <div>Loading…</div>
      ) : error ? (
        <ErrorBox error={error} />
      ) : (
        <TechniciansTable rows={data?.data} />
      )}
    </div>
  );
}

function TechniciansTable({ rows }: { rows: Technician[] | undefined }) {
  if (!rows || rows.length === 0) {
    return <p className="muted">No technicians found.</p>;
  }
  return (
    <table className="data-table">
      <thead>
        <tr>
          <th>Employee #</th>
          <th>Name</th>
          <th>Status</th>
          <th>Skills</th>
          <th>Email</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((t) => (
          <tr key={t.id} className="row-link">
            <td className="mono small">
              <Link to={`/technicians/${t.id}`} className="row-link-anchor">
                {t.employee_number}
              </Link>
            </td>
            <td>{t.first_name} {t.last_name}</td>
            <td>
              <span className={`badge tech-status-${t.status}`}>{t.status}</span>
            </td>
            <td>
              <div className="skill-chips">
                {t.skills.map((s) => (
                  <span key={s} className="skill-chip">{s}</span>
                ))}
              </div>
            </td>
            <td className="small muted">{t.email ?? "—"}</td>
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
