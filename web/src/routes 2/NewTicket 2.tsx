import { useState } from "react";
import { useNavigate } from "react-router-dom";

import { useCreateTicket } from "../api/hooks";
import type {
  TicketCreateInput,
  TicketPriority,
  TicketSource,
  TicketType,
} from "../api/types";

const emptyTicket: TicketCreateInput = {
  type: "support",
  source: "phone",
  subject: "",
  description: "",
  priority: "normal",
};

export function NewTicket() {
  const navigate = useNavigate();
  const [ticket, setTicket] = useState<TicketCreateInput>(emptyTicket);
  const create = useCreateTicket();

  const update = <K extends keyof TicketCreateInput>(
    key: K,
    value: TicketCreateInput[K],
  ) => setTicket((prev) => ({ ...prev, [key]: value }));

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload: TicketCreateInput = {
      ...ticket,
      description: ticket.description?.trim() || undefined,
      account_id: ticket.account_id?.trim() || undefined,
      assigned_queue: ticket.assigned_queue?.trim() || undefined,
    };
    try {
      const res = await create.mutateAsync(payload);
      navigate(`/tickets/${res.data.id}`);
    } catch {
      /* surfaced via create.error */
    }
  };

  return (
    <div>
      <h1>New ticket</h1>
      <p className="muted">
        Opens a ticket and starts the SLA monitor. Use the dashboard later to
        assign, reply, transition, or close.
      </p>

      <form onSubmit={onSubmit} className="form">
        <fieldset>
          <legend>Classification</legend>
          <div className="row-3">
            <Field label="Type">
              <select
                value={ticket.type}
                onChange={(e) => update("type", e.target.value as TicketType)}
              >
                <option value="support">support</option>
                <option value="billing_dispute">billing_dispute</option>
                <option value="outage">outage</option>
                <option value="install_request">install_request</option>
                <option value="equipment_swap">equipment_swap</option>
                <option value="cancellation_request">cancellation_request</option>
                <option value="change_request">change_request</option>
                <option value="internal">internal</option>
              </select>
            </Field>
            <Field label="Priority">
              <select
                value={ticket.priority ?? "normal"}
                onChange={(e) => update("priority", e.target.value as TicketPriority)}
              >
                <option value="low">low</option>
                <option value="normal">normal</option>
                <option value="high">high</option>
                <option value="urgent">urgent</option>
              </select>
            </Field>
            <Field label="Source">
              <select
                value={ticket.source}
                onChange={(e) => update("source", e.target.value as TicketSource)}
              >
                <option value="phone">phone</option>
                <option value="email">email</option>
                <option value="web">web</option>
                <option value="sms">sms</option>
                <option value="walk_in">walk_in</option>
                <option value="internal">internal</option>
              </select>
            </Field>
          </div>
        </fieldset>

        <fieldset>
          <legend>Description</legend>
          <Field label="Subject (one-line summary)">
            <input
              required
              maxLength={200}
              value={ticket.subject}
              onChange={(e) => update("subject", e.target.value)}
              placeholder="e.g. Customer router rebooting at random"
            />
          </Field>
          <Field label="Details (optional)">
            <textarea
              rows={4}
              value={ticket.description ?? ""}
              onChange={(e) => update("description", e.target.value)}
              placeholder="What did the customer say? What have you tried?"
            />
          </Field>
        </fieldset>

        <fieldset>
          <legend>Routing</legend>
          <Field label="Queue (optional)">
            <input
              value={ticket.assigned_queue ?? ""}
              onChange={(e) => update("assigned_queue", e.target.value)}
              placeholder="e.g. tier1, billing, field-ops"
            />
          </Field>
          <Field label="Linked account UUID (optional)">
            <input
              value={ticket.account_id ?? ""}
              onChange={(e) => update("account_id", e.target.value)}
              placeholder="UUID from the accounts page"
            />
          </Field>
        </fieldset>

        {create.error ? (
          <div className="error-box">
            {create.error instanceof Error
              ? create.error.message
              : "Failed to create"}
          </div>
        ) : null}

        <button type="submit" className="primary" disabled={create.isPending}>
          {create.isPending ? "Creating…" : "Create ticket"}
        </button>
      </form>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
    </label>
  );
}
