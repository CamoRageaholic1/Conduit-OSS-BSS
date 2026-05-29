import { useState } from "react";
import { Link, useParams } from "react-router-dom";

import { useTechnician, usePatchTechnician } from "../api/hooks";
import type { DispatchAssignment, TechnicianStatus } from "../api/types";

export function TechnicianDetail() {
  const { id } = useParams<{ id: string }>();
  const { data, isLoading, error } = useTechnician(id);
  const patch = usePatchTechnician();
  const [editing, setEditing] = useState(false);

  if (isLoading) return <div>Loading…</div>;
  if (error) return <ErrorBox error={error} />;
  if (!data) return <div>Not found</div>;

  const t = data.data;

  return (
    <div>
      <div className="page-header">
        <h1>
          {t.first_name} {t.last_name}{" "}
          <span className="mono small muted">({t.employee_number})</span>{" "}
          <span className={`badge tech-status-${t.status}`}>{t.status}</span>
        </h1>
        <Link to="/technicians" className="muted">← back to technicians</Link>
      </div>

      <div className="kv-grid">
        <KV label="Email" value={t.email ?? "—"} />
        <KV label="Phone" value={t.phone ?? "—"} />
        <KV label="Skills" value={t.skills.length > 0 ? t.skills.join(", ") : "—"} />
        <KV label="Notes" value={t.notes ?? "—"} />
        <KV label="Member since" value={formatDate(t.created_at)} />
      </div>

      <h2>Edit</h2>
      {editing ? (
        <EditForm
          tech={t}
          onSave={(patch_) =>
            patch.mutate(
              { id: id!, patch: patch_ },
              { onSuccess: () => setEditing(false) },
            )
          }
          onCancel={() => setEditing(false)}
          isPending={patch.isPending}
          error={patch.error}
        />
      ) : (
        <button type="button" className="secondary" onClick={() => setEditing(true)}>
          Edit technician
        </button>
      )}

      <h2>This week's schedule</h2>
      {!t.assignments || t.assignments.length === 0 ? (
        <p className="muted">No assignments this week.</p>
      ) : (
        <AssignmentList assignments={t.assignments} />
      )}
    </div>
  );
}

interface EditFormProps {
  tech: { first_name: string; last_name: string; email: string | null; phone: string | null; status: TechnicianStatus; skills: string[]; notes: string | null };
  onSave: (patch: Record<string, unknown>) => void;
  onCancel: () => void;
  isPending: boolean;
  error: unknown;
}
function EditForm({ tech, onSave, onCancel, isPending, error }: EditFormProps) {
  const [form, setForm] = useState({
    first_name: tech.first_name,
    last_name: tech.last_name,
    email: tech.email ?? "",
    phone: tech.phone ?? "",
    status: tech.status,
    skills: tech.skills.join(", "),
    notes: tech.notes ?? "",
  });
  const set = (key: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({
      first_name: form.first_name,
      last_name: form.last_name,
      email: form.email || null,
      phone: form.phone || null,
      status: form.status,
      skills: form.skills.split(",").map((s) => s.trim()).filter(Boolean),
      notes: form.notes || null,
    });
  };

  return (
    <form onSubmit={onSubmit} className="form">
      <fieldset>
        <legend>Details</legend>
        <div className="row-2">
          <div className="field">
            <label className="field-label">First name</label>
            <input required value={form.first_name} onChange={set("first_name")} />
          </div>
          <div className="field">
            <label className="field-label">Last name</label>
            <input required value={form.last_name} onChange={set("last_name")} />
          </div>
        </div>
        <div className="row-2">
          <div className="field">
            <label className="field-label">Email</label>
            <input type="email" value={form.email} onChange={set("email")} />
          </div>
          <div className="field">
            <label className="field-label">Phone</label>
            <input type="tel" value={form.phone} onChange={set("phone")} />
          </div>
        </div>
        <div className="field">
          <label className="field-label">Status</label>
          <select value={form.status} onChange={set("status")}>
            <option value="active">active</option>
            <option value="on_leave">on_leave</option>
            <option value="inactive">inactive</option>
          </select>
        </div>
        <div className="field">
          <label className="field-label">Skills (comma-separated)</label>
          <input value={form.skills} onChange={set("skills")} />
        </div>
        <div className="field">
          <label className="field-label">Notes</label>
          <textarea value={form.notes} onChange={set("notes")} rows={3} />
        </div>
      </fieldset>
      <div className="account-actions">
        <button type="submit" className="primary" disabled={isPending}>
          {isPending ? "Saving…" : "Save"}
        </button>
        <button type="button" className="secondary" onClick={onCancel}>Cancel</button>
        {error ? (
          <span className="error-box">
            {error instanceof Error ? error.message : "Save failed"}
          </span>
        ) : null}
      </div>
    </form>
  );
}

function AssignmentList({ assignments }: { assignments: DispatchAssignment[] }) {
  return (
    <table className="data-table">
      <thead>
        <tr>
          <th>Start</th>
          <th>End</th>
          <th>Status</th>
          <th>Ticket</th>
          <th>Notes</th>
        </tr>
      </thead>
      <tbody>
        {assignments.map((a) => (
          <tr key={a.id}>
            <td className="small">{formatDate(a.scheduled_start)}</td>
            <td className="small">{formatDate(a.scheduled_end)}</td>
            <td><span className={`badge dispatch-status-${a.status}`}>{a.status}</span></td>
            <td className="mono small">
              <Link to={`/dispatch/${a.id}`} className="row-link-anchor">
                view
              </Link>
            </td>
            <td className="small muted">{a.notes ?? "—"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function KV({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="kv">
      <span className="kv-label">{label}</span>
      <span className="kv-value">{value}</span>
    </div>
  );
}

function ErrorBox({ error }: { error: unknown }) {
  const msg = error instanceof Error ? error.message : String(error);
  return <div className="error-box">Failed to load: {msg}</div>;
}

function formatDate(iso: string): string {
  try { return new Date(iso).toLocaleString(); }
  catch { return iso; }
}
