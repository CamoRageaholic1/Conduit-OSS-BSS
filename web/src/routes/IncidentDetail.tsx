import { useState } from "react";
import { Link, useParams } from "react-router-dom";

import {
  useAddTicketComment,
  useIncident,
  useLinkChild,
  useTransitionTicket,
  useUnlinkChild,
} from "../api/hooks";
import type { IncidentChild, TicketStatus } from "../api/types";

const TRANSITIONS: Record<string, TicketStatus[]> = {
  new: ["assigned", "in_progress", "closed"],
  assigned: ["in_progress", "new", "closed"],
  in_progress: ["pending_customer", "resolved", "assigned", "closed"],
  pending_customer: ["in_progress", "resolved", "closed"],
  resolved: ["closed", "reopened"],
  closed: ["reopened"],
  reopened: ["in_progress", "assigned", "closed"],
};

export function IncidentDetail() {
  const { id } = useParams<{ id: string }>();
  const { data, isLoading, error } = useIncident(id);
  const transition = useTransitionTicket();
  const addComment = useAddTicketComment();
  const linkChild = useLinkChild();
  const unlinkChild = useUnlinkChild();

  const [commentDraft, setCommentDraft] = useState("");
  const [isPublic, setIsPublic] = useState(false);
  const [linkInput, setLinkInput] = useState("");

  if (isLoading) return <div>Loading incident…</div>;
  if (error) return <ErrorBox error={error} />;
  if (!data) return <div>Not found</div>;

  const inc = data.data;
  const allowed = TRANSITIONS[inc.status] ?? [];

  const onTransition = (to: TicketStatus) => {
    if (!id) return;
    const comment = window.prompt(`Transition to ${to} -- optional comment?`) ?? undefined;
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

  const onLinkChild = (e: React.FormEvent) => {
    e.preventDefault();
    if (!id || !linkInput.trim()) return;
    linkChild.mutate(
      { incidentId: id, childTicketId: linkInput.trim() },
      { onSuccess: () => setLinkInput("") },
    );
  };

  const onUnlink = (childId: string) => {
    if (!id) return;
    if (!window.confirm("Unlink this ticket from the incident?")) return;
    unlinkChild.mutate({ incidentId: id, childId });
  };

  return (
    <div>
      <div className="page-header">
        <h1>
          <code>{inc.ticket_number}</code>{" "}
          <span className={`badge badge-${inc.status}`}>{inc.status}</span>{" "}
          <span className={`badge priority-${inc.priority}`}>{inc.priority}</span>
        </h1>
        <Link to="/incidents" className="muted">back to incidents</Link>
      </div>

      <h2>{inc.subject}</h2>
      {inc.description ? <p className="muted">{inc.description}</p> : null}

      <div className="kv-grid">
        <KV label="Opened by" value={inc.opened_by} />
        <KV label="Opened" value={formatDate(inc.opened_at)} />
        <KV label="Queue" value={inc.assigned_queue ?? "—"} />
        <KV label="Affected customers" value={String(inc.children?.length ?? 0)} />
        <KV
          label="SLA response due"
          value={<SlaBadge due={inc.sla_response_due} met={inc.first_response_at !== null} status={inc.status} />}
        />
        <KV
          label="SLA resolution due"
          value={<SlaBadge due={inc.sla_resolution_due} met={inc.resolved_at !== null} status={inc.status} />}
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
            {s === "in_progress" && inc.status === "new" ? "Pick up" :
             s === "resolved" ? "Mark resolved" :
             s === "closed" ? "Close" :
             s === "reopened" ? "Reopen" :
             s === "pending_customer" ? "Pending customer" :
             s === "assigned" ? "Mark assigned" :
             s === "new" ? "Unclaim" :
             s}
          </button>
        ))}
      </div>

      <h2>Affected customers</h2>
      <AffectedTable
        children={inc.children}
        onUnlink={onUnlink}
        unlinkPending={unlinkChild.isPending}
      />

      <h2>Link existing ticket</h2>
      <form onSubmit={onLinkChild} className="inline-form">
        <input
          type="text"
          placeholder="Ticket UUID"
          value={linkInput}
          onChange={(e) => setLinkInput(e.target.value)}
          style={{ minWidth: 300 }}
        />
        <button type="submit" className="secondary" disabled={linkChild.isPending || !linkInput.trim()}>
          {linkChild.isPending ? "Linking…" : "Link"}
        </button>
      </form>
      {linkChild.error ? (
        <p className="error-box small">
          {linkChild.error instanceof Error ? linkChild.error.message : "Failed to link"}
        </p>
      ) : null}

      <h2>Thread</h2>
      {inc.comments.length === 0 ? (
        <p className="muted">No comments yet.</p>
      ) : (
        <ul className="comment-thread">
          {inc.comments.map((c) => (
            <li key={c.id} className={c.is_customer_visible ? "comment public" : "comment internal"}>
              <div className="comment-meta">
                <span className="comment-author">{c.author}</span>
                <span className="comment-time">{formatDate(c.created_at)}</span>
                {c.is_customer_visible
                  ? <span className="badge public-badge">customer-visible</span>
                  : <span className="badge internal-badge">internal</span>}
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
          <button
            type="submit"
            className="primary"
            disabled={addComment.isPending || !commentDraft.trim()}
          >
            {addComment.isPending ? "Adding…" : "Add comment"}
          </button>
        </div>
      </form>
    </div>
  );
}

function AffectedTable({
  children,
  onUnlink,
  unlinkPending,
}: {
  children: IncidentChild[] | undefined;
  onUnlink: (id: string) => void;
  unlinkPending: boolean;
}) {
  if (!children || children.length === 0) {
    return <p className="muted">No affected customers linked yet.</p>;
  }
  return (
    <table className="data-table incident-child-table">
      <thead>
        <tr>
          <th>#</th>
          <th>Account</th>
          <th>Subject</th>
          <th>Status</th>
          <th>Priority</th>
          <th>Opened</th>
          <th></th>
        </tr>
      </thead>
      <tbody>
        {children.map((c) => (
          <tr key={c.id}>
            <td className="mono small">
              <Link to={`/tickets/${c.id}`} className="row-link-anchor">{c.ticket_number}</Link>
            </td>
            <td className="mono small">{c.account_number ?? "—"}</td>
            <td>{c.subject}</td>
            <td><span className={`badge badge-${c.status}`}>{c.status}</span></td>
            <td><span className={`badge priority-${c.priority}`}>{c.priority}</span></td>
            <td className="small">{formatDate(c.opened_at)}</td>
            <td>
              <button
                type="button"
                className="small-btn danger"
                disabled={unlinkPending}
                onClick={() => onUnlink(c.id)}
              >
                Unlink
              </button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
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
}
function KV({ label, value }: KVProps) {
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
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}
