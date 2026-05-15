import { useState } from "react";
import { Link, useParams } from "react-router-dom";

import {
  useCreateException,
  useDeleteException,
  useTechnician,
  useTechnicianSchedule,
  useUpdateWeeklyPattern,
  usePatchTechnician,
  type WeeklyPatternInput,
} from "../api/hooks";
import type {
  DispatchAssignment,
  ScheduleException,
  ScheduleExceptionKind,
  TechnicianStatus,
  WeeklySlot,
} from "../api/types";

export function TechnicianDetail() {
  const { id } = useParams<{ id: string }>();
  const { data, isLoading, error } = useTechnician(id);
  const scheduleData = useTechnicianSchedule(id);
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

      <div style={{ marginTop: "1.5rem" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "1rem" }}>
          <h2 style={{ margin: 0 }}>Work Schedule</h2>
          <Link to={`/technicians/${id}/calendar`} className="small">View calendar</Link>
        </div>
        <SchedulePanel
          techId={id!}
          schedule={scheduleData.data?.data ?? null}
          isLoading={scheduleData.isLoading}
        />
      </div>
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

// ── Schedule panel ────────────────────────────────────────────────────

const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

interface SchedulePanelProps {
  techId: string;
  schedule: { weekly_pattern: WeeklySlot[]; exceptions: ScheduleException[] } | null;
  isLoading: boolean;
}

function SchedulePanel({ techId, schedule, isLoading }: SchedulePanelProps) {
  const updatePattern = useUpdateWeeklyPattern();
  const createException = useCreateException();
  const deleteException = useDeleteException();

  type DayState = { enabled: boolean; start: string; end: string };
  const initDays = (): DayState[] =>
    WEEKDAY_NAMES.map((_, wd) => {
      const row = schedule?.weekly_pattern.find((r) => r.weekday === wd);
      return row
        ? { enabled: true, start: row.start_time.slice(0, 5), end: row.end_time.slice(0, 5) }
        : { enabled: false, start: "08:00", end: "17:00" };
    });

  const [days, setDays] = useState<DayState[]>(() => initDays());
  const [showExForm, setShowExForm] = useState(false);
  const [exForm, setExForm] = useState<{
    kind: ScheduleExceptionKind;
    starts_at: string;
    ends_at: string;
    notes: string;
  }>({ kind: "pto", starts_at: "", ends_at: "", notes: "" });

  const onSavePattern = () => {
    const weekly_pattern = days
      .map((d, wd) =>
        d.enabled ? { weekday: wd, start_time: d.start, end_time: d.end } : null,
      )
      .filter(Boolean) as WeeklyPatternInput[];
    updatePattern.mutate({ techId, weekly_pattern });
  };

  const onAddException = (e: React.FormEvent) => {
    e.preventDefault();
    createException.mutate(
      { techId, body: { ...exForm, notes: exForm.notes || undefined } },
      { onSuccess: () => { setShowExForm(false); setExForm({ kind: "pto", starts_at: "", ends_at: "", notes: "" }); } },
    );
  };

  if (isLoading) return <p className="muted">Loading schedule...</p>;

  return (
    <div>
      <h3>Weekly pattern</h3>
      <div className="schedule-editor">
        {WEEKDAY_NAMES.map((name, wd) => (
          <div key={wd} className="schedule-day-row">
            <label className="checkbox" style={{ width: "3rem" }}>
              <input
                type="checkbox"
                checked={days[wd].enabled}
                onChange={(e) => setDays((d) => d.map((r, i) => i === wd ? { ...r, enabled: e.target.checked } : r))}
              />
              {name}
            </label>
            {days[wd].enabled ? (
              <>
                <input
                  type="time"
                  value={days[wd].start}
                  onChange={(e) => setDays((d) => d.map((r, i) => i === wd ? { ...r, start: e.target.value } : r))}
                />
                <span className="muted small">to</span>
                <input
                  type="time"
                  value={days[wd].end}
                  onChange={(e) => setDays((d) => d.map((r, i) => i === wd ? { ...r, end: e.target.value } : r))}
                />
              </>
            ) : (
              <span className="muted small">Off</span>
            )}
          </div>
        ))}
      </div>
      <button
        type="button"
        className="primary"
        onClick={onSavePattern}
        disabled={updatePattern.isPending}
        style={{ marginTop: "0.5rem" }}
      >
        {updatePattern.isPending ? "Saving..." : "Save pattern"}
      </button>
      {updatePattern.error ? <span className="error-box">{(updatePattern.error as Error).message}</span> : null}

      <h3 style={{ marginTop: "1.5rem" }}>Exceptions</h3>
      {schedule?.exceptions.length === 0 ? (
        <p className="muted">No exceptions.</p>
      ) : (
        <table className="data-table">
          <thead>
            <tr><th>Kind</th><th>From</th><th>To</th><th>Notes</th><th></th></tr>
          </thead>
          <tbody>
            {(schedule?.exceptions ?? []).map((ex) => (
              <tr key={ex.id}>
                <td><span className={`badge calendar-exception-${ex.kind}`}>{ex.kind}</span></td>
                <td className="small">{formatDate(ex.starts_at)}</td>
                <td className="small">{formatDate(ex.ends_at)}</td>
                <td className="small muted">{ex.notes ?? "—"}</td>
                <td>
                  <button
                    type="button"
                    className="danger small"
                    onClick={() => deleteException.mutate({ techId, exId: ex.id })}
                  >
                    Delete
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {showExForm ? (
        <form onSubmit={onAddException} className="form" style={{ marginTop: "1rem" }}>
          <div className="row-2">
            <div className="field">
              <label className="field-label">Kind</label>
              <select value={exForm.kind} onChange={(e) => setExForm((f) => ({ ...f, kind: e.target.value as ScheduleExceptionKind }))}>
                <option value="pto">PTO</option>
                <option value="sick">Sick</option>
                <option value="training">Training</option>
                <option value="on_call">On call</option>
                <option value="extra_shift">Extra shift</option>
                <option value="unavailable">Unavailable</option>
              </select>
            </div>
          </div>
          <div className="row-2">
            <div className="field">
              <label className="field-label">Starts at</label>
              <input type="datetime-local" required value={exForm.starts_at.slice(0, 16)} onChange={(e) => setExForm((f) => ({ ...f, starts_at: e.target.value + ":00Z" }))} />
            </div>
            <div className="field">
              <label className="field-label">Ends at</label>
              <input type="datetime-local" required value={exForm.ends_at.slice(0, 16)} onChange={(e) => setExForm((f) => ({ ...f, ends_at: e.target.value + ":00Z" }))} />
            </div>
          </div>
          <div className="field">
            <label className="field-label">Notes</label>
            <textarea rows={2} value={exForm.notes} onChange={(e) => setExForm((f) => ({ ...f, notes: e.target.value }))} />
          </div>
          <div className="account-actions">
            <button type="submit" className="primary" disabled={createException.isPending}>
              {createException.isPending ? "Adding..." : "Add exception"}
            </button>
            <button type="button" className="secondary" onClick={() => setShowExForm(false)}>Cancel</button>
          </div>
        </form>
      ) : (
        <button type="button" className="secondary" style={{ marginTop: "0.5rem" }} onClick={() => setShowExForm(true)}>
          Add exception
        </button>
      )}
    </div>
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
