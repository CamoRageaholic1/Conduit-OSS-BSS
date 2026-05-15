import { useState } from "react";
import { Link, useParams } from "react-router-dom";

import {
  useAddTicketComment,
  useAvailableTechnicians,
  useCreateDispatchForTicket,
  useDispatchAssignments,
  useTicket,
  useTransitionDispatch,
  useTransitionTicket,
} from "../api/hooks";
import type { DispatchDetail, DispatchStatus, TicketStatus } from "../api/types";

// State machine -- mirror of the server's VALID_TRANSITIONS map.
// Keep in sync with api/src/routes/tickets.ts.
const TRANSITIONS: Record<string, TicketStatus[]> = {
  new: ["assigned", "in_progress", "closed"],
  assigned: ["in_progress", "new", "closed"],
  in_progress: ["pending_customer", "resolved", "assigned", "closed"],
  pending_customer: ["in_progress", "resolved", "closed"],
  resolved: ["closed", "reopened"],
  closed: ["reopened"],
  reopened: ["in_progress", "assigned", "closed"],
};

export function TicketDetail() {
  const { id } = useParams<{ id: string }>();
  const { data, isLoading, error } = useTicket(id);
  const transition = useTransitionTicket();
  const addComment = useAddTicketComment();
  const [commentDraft, setCommentDraft] = useState("");
  const [isPublic, setIsPublic] = useState(false);
  const [showDispatchForm, setShowDispatchForm] = useState(false);

  if (isLoading) return <div>Loading ticket…</div>;
  if (error) return <ErrorBox error={error} />;
  if (!data) return <div>Not found</div>;

  const t = data.data;
  const allowed = TRANSITIONS[t.status] ?? [];

  const onTransition = (to: TicketStatus) => {
    if (!id) return;
    const verb =
      to === "closed" ? "Close" :
      to === "resolved" ? "Mark resolved" :
      to === "reopened" ? "Reopen" :
      to === "pending_customer" ? "Move to pending customer" :
      to === "in_progress" ? "Pick up" :
      to === "assigned" ? "Mark assigned" :
      `Transition to ${to}`;
    const comment = window.prompt(`${verb} -- optional comment for the thread?`) ?? undefined;
    transition.mutate({ ticketId: id, to, comment: comment || undefined });
  };

  const onAddComment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!id || !commentDraft.trim()) return;
    addComment.mutate(
      { ticketId: id, body: commentDraft, isCustomerVisible: isPublic },
      { onSuccess: () => { setCommentDraft(""); setIsPublic(false); } },
    );
  };

  return (
    <div>
      <div className="page-header">
        <h1>
          <code>{t.ticket_number}</code>{" "}
          <span className={`badge badge-${t.status}`}>{t.status}</span>{" "}
          <span className={`badge priority-${t.priority}`}>{t.priority}</span>
        </h1>
        <Link to="/tickets" className="muted">← back to tickets</Link>
      </div>

      <DispatchPanel
        ticketId={id!}
        showForm={showDispatchForm}
        onShowForm={() => setShowDispatchForm(true)}
        onHideForm={() => setShowDispatchForm(false)}
      />

      <h2>{t.subject}</h2>
      {t.description ? <p className="muted">{t.description}</p> : null}

      <div className="kv-grid">
        <KV label="Type" value={t.type} />
        <KV label="Source" value={t.source} />
        <KV label="Opened by" value={t.opened_by} />
        <KV label="Opened" value={formatDate(t.opened_at)} />
        <KV label="Queue" value={t.assigned_queue ?? "—"} />
        <KV label="Assigned to" value={t.assigned_to ?? "—"} mono />
        <KV
          label="Account"
          value={
            t.account_id ? (
              <Link to={`/accounts/${t.account_id}`} className="mono small">
                {t.account_id.slice(0, 8)}…
              </Link>
            ) : "—"
          }
        />
        <KV
          label="Linked invoice"
          value={t.linked_invoice_id ? t.linked_invoice_id.slice(0, 8) + "…" : "—"}
          mono
        />
        <KV
          label="SLA response due"
          value={<SlaBadge due={t.sla_response_due} met={t.first_response_at !== null} status={t.status} />}
        />
        <KV
          label="SLA resolution due"
          value={<SlaBadge due={t.sla_resolution_due} met={t.resolved_at !== null} status={t.status} />}
        />
      </div>

      <h2>Actions</h2>
      <div className="account-actions">
        {allowed.map((s) => (
          <button
            key={s}
            type="button"
            className={s === "closed" ? "danger" : "secondary"}
            disabled={transition.isPending}
            onClick={() => onTransition(s)}
          >
            {s === "in_progress" && t.status === "new" ? "Pick up" :
             s === "resolved" ? "Mark resolved" :
             s === "closed" ? "Close" :
             s === "reopened" ? "Reopen" :
             s === "pending_customer" ? "Pending customer" :
             s === "assigned" ? "Mark assigned" :
             s === "new" ? "Unclaim" :
             s}
          </button>
        ))}
        {transition.error ? (
          <span className="error-box">
            {transition.error instanceof Error ? transition.error.message : "transition failed"}
          </span>
        ) : null}
      </div>

      <h2>Thread</h2>
      {t.comments.length === 0 ? (
        <p className="muted">No comments yet.</p>
      ) : (
        <ul className="comment-thread">
          {t.comments.map((c) => (
            <li key={c.id} className={c.is_customer_visible ? "comment public" : "comment internal"}>
              <div className="comment-meta">
                <span className="comment-author">{c.author}</span>
                <span className="comment-time">{formatDate(c.created_at)}</span>
                {c.is_customer_visible ? <span className="badge public-badge">customer-visible</span> : <span className="badge internal-badge">internal</span>}
              </div>
              <div className="comment-body">{c.body}</div>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={onAddComment} className="comment-form">
        <textarea
          value={commentDraft}
          onChange={(e) => setCommentDraft(e.target.value)}
          placeholder="Add to the thread…"
          rows={3}
        />
        <div className="comment-form-actions">
          <label className="checkbox">
            <input
              type="checkbox"
              checked={isPublic}
              onChange={(e) => setIsPublic(e.target.checked)}
            />
            Customer-visible (default: internal-only)
          </label>
          <button type="submit" className="primary" disabled={addComment.isPending || !commentDraft.trim()}>
            {addComment.isPending ? "Adding…" : "Add comment"}
          </button>
        </div>
      </form>
    </div>
  );
}

// ── Dispatch panel ─────────────────────────────────────────────────────

const DISPATCH_TRANSITIONS_PANEL: Record<string, DispatchStatus[]> = {
  scheduled: ["en_route", "cancelled"],
  en_route: ["on_site", "cancelled", "no_show"],
  on_site: ["completed", "cancelled"],
  completed: [],
  cancelled: [],
  no_show: ["scheduled"],
};

interface DispatchPanelProps {
  ticketId: string;
  showForm: boolean;
  onShowForm: () => void;
  onHideForm: () => void;
}
function DispatchPanel({ ticketId, showForm, onShowForm, onHideForm }: DispatchPanelProps) {
  // Fetch today's board assignments and look for this ticket.
  // Operators dispatch from the board; this panel surfaces the active assignment.
  const today = new Date().toISOString().slice(0, 10);
  const { data } = useDispatchAssignments({ date: today });
  const createDispatch = useCreateDispatchForTicket();
  const transitionDispatch = useTransitionDispatch();
  const [form, setForm] = useState({ technician_id: "", scheduled_start: "", scheduled_end: "", notes: "" });

  const ticketAssignments: DispatchDetail[] = (data?.data ?? []).filter(
    (a) => a.ticket_id === ticketId,
  );
  const active = ticketAssignments.find(
    (a) => !["completed", "cancelled"].includes(a.status),
  ) ?? null;

  const windowReady = !!(form.scheduled_start && form.scheduled_end);
  const { data: availData, isFetching: availFetching } = useAvailableTechnicians({
    start: form.scheduled_start,
    end: form.scheduled_end,
  });
  const availableTechs = (availData?.data ?? []).filter((t) => t.available);

  const onDispatch = (e: React.FormEvent) => {
    e.preventDefault();
    createDispatch.mutate(
      {
        ticketId,
        body: {
          technician_id: form.technician_id,
          scheduled_start: form.scheduled_start,
          scheduled_end: form.scheduled_end,
          notes: form.notes || undefined,
        },
      },
      { onSuccess: () => onHideForm() },
    );
  };

  const onTransition = (to: DispatchStatus) => {
    if (!active) return;
    let note: string | undefined;
    if (to === "completed") note = window.prompt("Completion note (optional)?") ?? undefined;
    transitionDispatch.mutate({ id: active.id, to, note: note || undefined });
  };

  return (
    <div className="dispatch-panel">
      <h2>Dispatch</h2>
      {active ? (
        <div className="dispatch-panel-active">
          <div className="kv-grid">
            <KV label="Technician" value={
              <Link to={`/technicians/${active.technician_id}`} className="row-link-anchor">
                {active.first_name} {active.last_name}
              </Link>
            } />
            <KV label="Window" value={`${formatDate(active.scheduled_start)} — ${formatDate(active.scheduled_end)}`} />
            <KV label="Status" value={<span className={`badge dispatch-status-${active.status}`}>{active.status}</span>} />
          </div>
          {(DISPATCH_TRANSITIONS_PANEL[active.status] ?? []).length > 0 ? (
            <div className="account-actions">
              {(DISPATCH_TRANSITIONS_PANEL[active.status] ?? []).map((s) => (
                <button
                  key={s}
                  type="button"
                  className={s === "cancelled" ? "danger" : "secondary"}
                  disabled={transitionDispatch.isPending}
                  onClick={() => onTransition(s)}
                >
                  {s === "en_route" ? "En route" :
                   s === "on_site" ? "On site" :
                   s === "completed" ? "Completed" :
                   s === "cancelled" ? "Cancel" :
                   s === "no_show" ? "No show" :
                   s === "scheduled" ? "Rebook" :
                   s}
                </button>
              ))}
            </div>
          ) : null}
          <Link to={`/dispatch/${active.id}`} className="small muted">View full dispatch record</Link>
        </div>
      ) : (
        <>
          {showForm ? (
            <form onSubmit={onDispatch} className="inline-form">
              <label className="field-label small">Start</label>
              <input
                type="datetime-local"
                required
                onChange={(e) => setForm((f) => ({ ...f, scheduled_start: e.target.value + ":00Z", technician_id: "" }))}
              />
              <label className="field-label small">End</label>
              <input
                type="datetime-local"
                required
                onChange={(e) => setForm((f) => ({ ...f, scheduled_end: e.target.value + ":00Z", technician_id: "" }))}
              />
              <label className="field-label small">Technician</label>
              {!windowReady ? (
                <select disabled>
                  <option>Pick a time window first</option>
                </select>
              ) : availFetching ? (
                <select disabled><option>Checking availability…</option></select>
              ) : availableTechs.length === 0 ? (
                <p className="error-box small">No technicians available for this window — adjust the time or check schedules.</p>
              ) : (
                <select
                  required
                  value={form.technician_id}
                  onChange={(e) => setForm((f) => ({ ...f, technician_id: e.target.value }))}
                >
                  <option value="">Select a technician</option>
                  {availableTechs.map((t) => (
                    <option key={t.technician_id} value={t.technician_id}>
                      {t.name}{t.skills.length > 0 ? ` (${t.skills.join(", ")})` : ""}
                    </option>
                  ))}
                </select>
              )}
              <input
                type="text"
                placeholder="Notes"
                value={form.notes}
                onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
              />
              <button type="submit" className="primary" disabled={createDispatch.isPending || !form.technician_id}>
                {createDispatch.isPending ? "Dispatching…" : "Dispatch"}
              </button>
              <button type="button" className="secondary" onClick={onHideForm}>Cancel</button>
              {createDispatch.error ? (
                <span className="error-box">
                  {createDispatch.error instanceof Error ? createDispatch.error.message : "Failed"}
                </span>
              ) : null}
            </form>
          ) : (
            <button type="button" className="secondary" onClick={onShowForm}>
              Dispatch technician
            </button>
          )}
        </>
      )}
    </div>
  );
}

function SlaBadge({ due, met, status }: { due: string; met: boolean; status: string }) {
  if (met) return <span className="sla-met">met ({formatDate(due)})</span>;
  if (status === "closed" || status === "resolved") return <span className="muted">—</span>;
  const remaining = new Date(due).getTime() - Date.now();
  if (remaining < 0) {
    const hoursLate = Math.round(-remaining / 3600_000);
    return <span className="sla-breach">breached {hoursLate}h ago</span>;
  }
  const hours = Math.round(remaining / 3600_000);
  return <span className={hours < 24 ? "sla-soon" : "muted"}>{hours}h left ({formatDate(due)})</span>;
}

interface KVProps {
  label: string;
  value: React.ReactNode;
  mono?: boolean;
}
function KV({ label, value, mono }: KVProps) {
  return (
    <div className="kv">
      <span className="kv-label">{label}</span>
      <span className={`kv-value ${mono ? "mono small" : ""}`}>{value}</span>
    </div>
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
