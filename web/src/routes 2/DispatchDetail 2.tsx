import { useState } from "react";
import { Link, useParams } from "react-router-dom";

import { useDispatch, usePatchDispatch, useTransitionDispatch } from "../api/hooks";
import type { DispatchStatus } from "../api/types";

const DISPATCH_TRANSITIONS: Record<string, DispatchStatus[]> = {
  scheduled: ["en_route", "cancelled"],
  en_route: ["on_site", "cancelled", "no_show"],
  on_site: ["completed", "cancelled"],
  completed: [],
  cancelled: [],
  no_show: ["scheduled"],
};

export function DispatchDetail() {
  const { id } = useParams<{ id: string }>();
  const { data, isLoading, error } = useDispatch(id);
  const transition = useTransitionDispatch();
  const patch = usePatchDispatch();
  const [showReschedule, setShowReschedule] = useState(false);
  const [rescheduleForm, setRescheduleForm] = useState({ scheduled_start: "", scheduled_end: "", notes: "" });

  if (isLoading) return <div>Loading…</div>;
  if (error) return <ErrorBox error={error} />;
  if (!data) return <div>Not found</div>;

  const a = data.data;
  const allowed = DISPATCH_TRANSITIONS[a.status] ?? [];

  const onTransition = (to: DispatchStatus) => {
    if (!id) return;
    let note: string | undefined;
    if (to === "completed") {
      note = window.prompt("Add a completion note (optional)?") ?? undefined;
    }
    transition.mutate({ id, to, note: note || undefined });
  };

  const onReschedule = (e: React.FormEvent) => {
    e.preventDefault();
    if (!id) return;
    patch.mutate(
      {
        id,
        patch: {
          scheduled_start: rescheduleForm.scheduled_start || undefined,
          scheduled_end: rescheduleForm.scheduled_end || undefined,
          notes: rescheduleForm.notes || undefined,
        },
      },
      { onSuccess: () => setShowReschedule(false) },
    );
  };

  return (
    <div>
      <div className="page-header">
        <h1>
          Dispatch{" "}
          <span className={`badge dispatch-status-${a.status}`}>{a.status}</span>
        </h1>
        <Link to="/dispatch" className="muted">← back to dispatch board</Link>
      </div>

      <div className="kv-grid">
        <KV label="Ticket" value={
          <Link to={`/tickets/${a.ticket_id}`} className="row-link-anchor">
            {a.ticket_subject}
          </Link>
        } />
        <KV label="Priority" value={<span className={`badge priority-${a.ticket_priority}`}>{a.ticket_priority}</span>} />
        <KV label="Technician" value={
          <Link to={`/technicians/${a.technician_id}`} className="row-link-anchor">
            {a.first_name} {a.last_name} ({a.employee_number})
          </Link>
        } />
        <KV label="Scheduled start" value={formatDate(a.scheduled_start)} />
        <KV label="Scheduled end" value={formatDate(a.scheduled_end)} />
        <KV label="En route at" value={a.en_route_at ? formatDate(a.en_route_at) : "—"} />
        <KV label="Arrived at" value={a.arrived_at ? formatDate(a.arrived_at) : "—"} />
        <KV label="Completed at" value={a.completed_at ? formatDate(a.completed_at) : "—"} />
        <KV label="Assigned by" value={a.assigned_by} />
        <KV label="Notes" value={a.notes ?? "—"} />
      </div>

      {allowed.length > 0 ? (
        <>
          <h2>Actions</h2>
          <div className="account-actions">
            {allowed.map((s) => (
              <button
                key={s}
                type="button"
                className={s === "cancelled" ? "danger" : "secondary"}
                disabled={transition.isPending}
                onClick={() => onTransition(s)}
              >
                {s === "en_route" ? "Mark en route" :
                 s === "on_site" ? "Mark on site" :
                 s === "completed" ? "Mark completed" :
                 s === "cancelled" ? "Cancel" :
                 s === "no_show" ? "No show" :
                 s === "scheduled" ? "Rebook (scheduled)" :
                 s}
              </button>
            ))}
            {transition.error ? (
              <span className="error-box">
                {transition.error instanceof Error ? transition.error.message : "Transition failed"}
              </span>
            ) : null}
          </div>
        </>
      ) : null}

      {a.status === "scheduled" || a.status === "en_route" ? (
        <>
          <h2>Reschedule</h2>
          {showReschedule ? (
            <form onSubmit={onReschedule} className="inline-form">
              <input
                type="datetime-local"
                value={rescheduleForm.scheduled_start}
                onChange={(e) => setRescheduleForm((f) => ({ ...f, scheduled_start: e.target.value + ":00Z" }))}
              />
              <input
                type="datetime-local"
                value={rescheduleForm.scheduled_end}
                onChange={(e) => setRescheduleForm((f) => ({ ...f, scheduled_end: e.target.value + ":00Z" }))}
              />
              <input
                type="text"
                placeholder="Notes"
                value={rescheduleForm.notes}
                onChange={(e) => setRescheduleForm((f) => ({ ...f, notes: e.target.value }))}
              />
              <button type="submit" className="primary" disabled={patch.isPending}>
                {patch.isPending ? "Saving…" : "Save"}
              </button>
              <button type="button" className="secondary" onClick={() => setShowReschedule(false)}>Cancel</button>
              {patch.error ? (
                <span className="error-box">
                  {patch.error instanceof Error ? patch.error.message : "Failed"}
                </span>
              ) : null}
            </form>
          ) : (
            <button type="button" className="secondary" onClick={() => setShowReschedule(true)}>
              Reschedule
            </button>
          )}
        </>
      ) : null}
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
