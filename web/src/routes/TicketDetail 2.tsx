import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";

import {
  useAddTicketComment,
  useCreateDispatchForTicket,
  useDispatchAssignments,
  usePromoteToIncident,
  useTicket,
  useTransitionDispatch,
  useTransitionTicket,
  useKbSearch,
} from "../api/hooks";
import type { DispatchDetail, DispatchStatus, TicketStatus, KbSearchHit } from "../api/types";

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
  const navigate = useNavigate();
  const { data, isLoading, error } = useTicket(id);
  const transition = useTransitionTicket();
  const addComment = useAddTicketComment();
  const promoteToIncident = usePromoteToIncident();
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

  const onPromote = () => {
    if (!id) return;
    if (!window.confirm("Promote this ticket to an outage incident? This cannot be undone.")) return;
    promoteToIncident.mutate(
      { ticketId: id },
      {
        onSuccess: (res) => {
          navigate(`/incidents/${res.data.id}`);
        },
      },
    );
  };

  return (
    <div>
      {/* Parent incident banner */}
      {t.parent ? (
        <div className="incident-banner">
          Part of outage{" "}
          <strong>{t.parent.ticket_number}</strong> -- {t.parent.subject}{" "}
          <Link to={`/incidents/${t.parent.id}`}>view incident</Link>
        </div>
      ) : null}

      <div className="page-header">
        <h1>
          <code>{t.ticket_number}</code>{" "}
          <span className={`badge badge-${t.status}`}>{t.status}</span>{" "}
          <span className={`badge priority-${t.priority}`}>{t.priority}</span>
        </h1>
        <Link to="/tickets" className="muted">back to tickets</Link>
      </div>

      {/* Outage child-ticket link */}
      {t.children_count > 0 && t.type === "outage" ? (
        <p className="muted small">
          <Link to={`/incidents/${t.id}`}>{t.children_count} child ticket{t.children_count !== 1 ? "s" : ""} -- view incident</Link>
        </p>
      ) : null}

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
        {t.children_count === 0 && t.type !== "outage" ? (
          <button
            type="button"
            className="secondary"
            disabled={promoteToIncident.isPending}
            onClick={onPromote}
          >
            {promoteToIncident.isPending ? "Promoting…" : "Promote to incident"}
          </button>
        ) : null}
        {transition.error ? (
          <span className="error-box">
            {transition.error instanceof Error ? transition.error.message : "transition failed"}
          </span>
        ) : null}
      </div>

      <PlaybookPanel ticketType={t.type} subject={t.subject} />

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
            <KV label="Window" value={`${formatDate(active.scheduled_start)} -- ${formatDate(active.scheduled_end)}`} />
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
              <input
                type="text"
                placeholder="Technician ID (UUID)"
                required
                value={form.technician_id}
                onChange={(e) => setForm((f) => ({ ...f, technician_id: e.target.value }))}
              />
              <input
                type="datetime-local"
                required
                onChange={(e) => setForm((f) => ({ ...f, scheduled_start: e.target.value + ":00Z" }))}
              />
              <input
                type="datetime-local"
                required
                onChange={(e) => setForm((f) => ({ ...f, scheduled_end: e.target.value + ":00Z" }))}
              />
              <input
                type="text"
                placeholder="Notes"
                value={form.notes}
                onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
              />
              <button type="submit" className="primary" disabled={createDispatch.isPending}>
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

// ── Playbook panel ─────────────────────────────────────────────────────

function typeToKeyword(type: string): string {
  const map: Record<string, string> = {
    install_request: "install",
    billing_dispute: "billing",
    outage: "outage",
    equipment_swap: "equipment",
    cancellation_request: "cancellation",
    change_request: "change",
    support: "support",
    internal: "internal",
  };
  return map[type] ?? type;
}

interface PlaybookPanelProps {
  ticketType: string;
  subject: string;
}

function PlaybookPanel({ ticketType, subject }: PlaybookPanelProps) {
  const keyword = typeToKeyword(ticketType);
  const query = `${keyword} ${subject}`.slice(0, 80);
  const { data } = useKbSearch(query);
  const hits: KbSearchHit[] = (data?.data ?? []).slice(0, 3);

  if (hits.length === 0) {
    return (
      <div className="playbook-panel playbook-empty">
        No playbooks yet --{" "}
        <Link to={`/kb/new?title=${encodeURIComponent(subject)}`} target="_blank" rel="noopener noreferrer">
          write one
        </Link>
      </div>
    );
  }

  return (
    <div className="playbook-panel">
      <span className="playbook-label">Playbook:</span>
      {hits.map((h) => (
        <a
          key={h.slug}
          href={`/kb/${h.slug}`}
          target="_blank"
          rel="noopener noreferrer"
          className="playbook-link"
        >
          {h.title}
        </a>
      ))}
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
