import { useState } from "react";
import { Link, useParams } from "react-router-dom";

import {
  useAddTicketComment,
  useTicket,
  useTransitionTicket,
} from "../api/hooks";
import type { TicketStatus } from "../api/types";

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
