import { useState } from "react";
import { useNavigate } from "react-router-dom";

import { useCreateIncident } from "../api/hooks";
import type { TicketPriority, TicketSource } from "../api/types";

const PRIORITIES: TicketPriority[] = ["urgent", "high", "normal", "low"];
const SOURCES: TicketSource[] = ["phone", "email", "web", "sms", "walk_in", "internal", "workflow"];

export function NewIncident() {
  const navigate = useNavigate();
  const createIncident = useCreateIncident();

  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<TicketPriority>("urgent");
  const [source, setSource] = useState<TicketSource>("internal");
  const [queue, setQueue] = useState("");
  const [childIdsRaw, setChildIdsRaw] = useState("");

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const childIds = childIdsRaw
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    createIncident.mutate(
      {
        subject,
        description: description || undefined,
        priority,
        source,
        assigned_queue: queue || undefined,
        child_ticket_ids: childIds.length > 0 ? childIds : undefined,
      },
      {
        onSuccess: (res) => {
          navigate(`/incidents/${res.data.id}`);
        },
      },
    );
  };

  return (
    <div>
      <div className="page-header">
        <h1>New Incident</h1>
      </div>

      <form onSubmit={onSubmit} className="form-stack" style={{ maxWidth: 600 }}>
        <label>
          <span className="field-label">Subject *</span>
          <input
            type="text"
            required
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Fiber cut on Main St"
          />
        </label>

        <label>
          <span className="field-label">Description</span>
          <textarea
            rows={4}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What happened, what areas are affected, initial diagnosis…"
          />
        </label>

        <label>
          <span className="field-label">Priority</span>
          <select value={priority} onChange={(e) => setPriority(e.target.value as TicketPriority)}>
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
        </label>

        <label>
          <span className="field-label">Source</span>
          <select value={source} onChange={(e) => setSource(e.target.value as TicketSource)}>
            {SOURCES.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </label>

        <label>
          <span className="field-label">Queue (optional)</span>
          <input
            type="text"
            value={queue}
            onChange={(e) => setQueue(e.target.value)}
            placeholder="noc, tier1, field…"
          />
        </label>

        <label>
          <span className="field-label">Link existing tickets (optional)</span>
          <textarea
            rows={3}
            value={childIdsRaw}
            onChange={(e) => setChildIdsRaw(e.target.value)}
            placeholder="Paste ticket UUIDs separated by commas or newlines"
          />
          <span className="field-hint muted small">
            UUIDs only. Invalid IDs are skipped with a warning.
          </span>
        </label>

        {createIncident.error ? (
          <div className="error-box">
            {createIncident.error instanceof Error
              ? createIncident.error.message
              : "Failed to create incident"}
          </div>
        ) : null}

        <div className="form-actions">
          <button type="submit" className="primary" disabled={createIncident.isPending || !subject.trim()}>
            {createIncident.isPending ? "Creating…" : "Create incident"}
          </button>
        </div>
      </form>
    </div>
  );
}
