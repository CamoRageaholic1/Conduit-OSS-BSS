import { useState } from "react";
import { useParams } from "react-router-dom";

import { useAddCustomerComment, useCustomerTicket } from "../api/hooks";

export function TicketDetailScreen() {
  const { id } = useParams<{ id: string }>();
  const ticket = useCustomerTicket(id);
  const addComment = useAddCustomerComment();

  const [commentText, setCommentText] = useState("");

  const t = ticket.data?.data;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!id || !commentText.trim()) return;
    await addComment.mutateAsync({ ticketId: id, body: commentText.trim() });
    setCommentText("");
  }

  return (
    <div className="portal-page">
      {t ? (
        <>
          <div className="portal-page-header">
            <h1 className="portal-page-title">{t.subject}</h1>
            <span className={`portal-badge portal-badge-${t.status}`}>{t.status}</span>
          </div>

          <div className="portal-muted portal-ticket-meta">
            {t.ticket_number} &bull; Opened {new Date(t.opened_at).toLocaleDateString()}
          </div>

          {t.description ? (
            <div className="portal-card portal-card-full portal-ticket-body">
              {t.description}
            </div>
          ) : null}

          <h2 className="portal-section-title">Messages</h2>

          {t.comments.length === 0 ? (
            <p className="portal-muted">No messages yet.</p>
          ) : null}

          <div className="portal-comments">
            {t.comments.map((c) => (
              <div key={c.id} className="portal-comment">
                <div className="portal-comment-meta">
                  <span className="portal-comment-author">{c.author}</span>
                  <span className="portal-comment-date">
                    {new Date(c.created_at).toLocaleString()}
                  </span>
                </div>
                <div className="portal-comment-body">{c.body}</div>
              </div>
            ))}
          </div>

          {!["closed", "resolved"].includes(t.status) ? (
            <form onSubmit={handleSubmit} className="portal-form" style={{ marginTop: "1.5rem" }}>
              <label className="portal-label">
                Add a message
                <textarea
                  className="portal-input portal-textarea"
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  rows={4}
                  required
                />
              </label>
              <button
                type="submit"
                className="portal-btn portal-btn-primary"
                disabled={addComment.isPending}
              >
                {addComment.isPending ? "Sending…" : "Send message"}
              </button>
            </form>
          ) : null}
        </>
      ) : ticket.isLoading ? (
        <p>Loading…</p>
      ) : (
        <p className="portal-error">Ticket not found.</p>
      )}
    </div>
  );
}
