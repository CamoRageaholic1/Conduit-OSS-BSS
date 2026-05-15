import { useState } from "react";
import { useNavigate } from "react-router-dom";

import { useCreateCustomerTicket } from "../api/hooks";

const TICKET_TYPES = [
  { value: "support", label: "Technical support" },
  { value: "billing_question", label: "Billing question" },
  { value: "outage_report", label: "Report an outage" },
] as const;

export function NewTicketScreen() {
  const navigate = useNavigate();
  const createTicket = useCreateCustomerTicket();

  const [type, setType] = useState<string>("support");
  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const result = await createTicket.mutateAsync({ type, subject, description });
    navigate(`/customer/tickets/${result.data.id}`, { replace: true });
  }

  return (
    <div className="portal-page">
      <h1 className="portal-page-title">Open a support ticket</h1>

      <form onSubmit={handleSubmit} className="portal-form portal-form-narrow">
        <label className="portal-label">
          Type
          <select
            className="portal-input"
            value={type}
            onChange={(e) => setType(e.target.value)}
          >
            {TICKET_TYPES.map((t) => (
              <option key={t.value} value={t.value}>{t.label}</option>
            ))}
          </select>
        </label>

        <label className="portal-label">
          Subject
          <input
            type="text"
            className="portal-input"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            maxLength={200}
            required
          />
        </label>

        <label className="portal-label">
          Description
          <textarea
            className="portal-input portal-textarea"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={5}
            maxLength={5000}
          />
        </label>

        {createTicket.error ? (
          <div className="portal-alert portal-alert-error">
            {createTicket.error.message}
          </div>
        ) : null}

        <button
          type="submit"
          className="portal-btn portal-btn-primary"
          disabled={createTicket.isPending}
        >
          {createTicket.isPending ? "Submitting…" : "Submit ticket"}
        </button>
      </form>
    </div>
  );
}
