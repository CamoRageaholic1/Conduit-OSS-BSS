import { useState } from "react";
import { useNavigate } from "react-router-dom";

import { useCreateWebhookSubscription } from "../../api/hooks";
import type { IntegrationEventType, WebhookSubscriptionCreateResponse } from "../../api/types";

const EVENT_TYPES: IntegrationEventType[] = [
  "ticket.created",
  "ticket.transitioned",
  "dispatch.scheduled",
  "dispatch.completed",
  "invoice.paid",
  "account.created",
  "*",
];

export function NewWebhookSubscription() {
  const navigate = useNavigate();
  const create = useCreateWebhookSubscription();

  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [eventTypes, setEventTypes] = useState<IntegrationEventType[]>([]);
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<WebhookSubscriptionCreateResponse | null>(null);
  const [copied, setCopied] = useState(false);

  function toggleEvent(e: IntegrationEventType) {
    setEventTypes((prev) =>
      prev.includes(e) ? prev.filter((x) => x !== e) : [...prev, e],
    );
  }

  async function handleSubmit(ev: React.FormEvent) {
    ev.preventDefault();
    if (eventTypes.length === 0) { setError("Select at least one event type"); return; }
    try {
      const res = await create.mutateAsync({
        name,
        url,
        event_types: eventTypes,
        description: description || undefined,
      });
      setResult(res);
    } catch {
      setError("Failed to create webhook subscription");
    }
  }

  function handleCopy() {
    if (!result) return;
    navigator.clipboard.writeText(result.signing_secret);
    setCopied(true);
  }

  if (result) {
    return (
      <div>
        <h2>Webhook Created</h2>
        <p className="warning-banner">
          This signing secret is shown only once. Copy it now and store it securely.
          Use it to verify incoming webhook payloads via HMAC-SHA256.
        </p>
        <div className="copy-once-chip">
          <code>{result.signing_secret}</code>
          <button type="button" className="small-btn" onClick={handleCopy}>
            {copied ? "Copied!" : "Copy"}
          </button>
        </div>
        <button type="button" className="small-btn" onClick={() => navigate("/integrations/webhooks")}>
          Done
        </button>
      </div>
    );
  }

  return (
    <div>
      <h2>New Webhook Subscription</h2>
      {error && <p className="error-banner">{error}</p>}
      <form onSubmit={handleSubmit} className="form-stack">
        <label>
          <span className="field-label">Name</span>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            maxLength={200}
          />
        </label>
        <label>
          <span className="field-label">Endpoint URL</span>
          <input
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            required
            placeholder="https://example.com/webhook"
          />
        </label>
        <fieldset>
          <legend className="field-label">Event Types</legend>
          {EVENT_TYPES.map((et) => (
            <label key={et} className="checkbox-label">
              <input
                type="checkbox"
                checked={eventTypes.includes(et)}
                onChange={() => toggleEvent(et)}
              />
              {et === "*" ? "* (all events)" : et}
            </label>
          ))}
        </fieldset>
        <label>
          <span className="field-label">Description (optional)</span>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={2}
          />
        </label>
        <button type="submit" className="primary-btn" disabled={create.isPending}>
          {create.isPending ? "Creating..." : "Create Webhook"}
        </button>
      </form>
    </div>
  );
}
