import { useState } from "react";

import { useWebhookDeliveries, useWebhookSubscriptions, useRetryWebhookDelivery } from "../../api/hooks";
import type { WebhookDelivery } from "../../api/types";

function StatusBadge({ status }: { status: WebhookDelivery["status"] }) {
  const cls = status === "success" ? "active" : status === "failed" ? "cancelled" : "pending";
  return <span className={`badge badge-${cls}`}>{status}</span>;
}

function DeliveryRow({
  d,
  onRetry,
  onSelect,
}: {
  d: WebhookDelivery;
  onRetry: (id: string) => void;
  onSelect: (d: WebhookDelivery) => void;
}) {
  return (
    <tr>
      <td>
        <button type="button" className="link-btn" onClick={() => onSelect(d)}>
          {d.event_type}
        </button>
      </td>
      <td><StatusBadge status={d.status} /></td>
      <td>{d.http_status ?? "N/A"}</td>
      <td>{d.attempt}</td>
      <td>{new Date(d.triggered_at).toLocaleString()}</td>
      <td>
        {d.status === "failed" && (
          <button type="button" className="small-btn" onClick={() => onRetry(d.id)}>
            Retry
          </button>
        )}
      </td>
    </tr>
  );
}

export function WebhookDeliveries() {
  const { data: subs } = useWebhookSubscriptions();
  const [subscriptionId, setSubscriptionId] = useState<string>("");
  const { data, isLoading } = useWebhookDeliveries(subscriptionId || undefined);
  const retry = useRetryWebhookDelivery();
  const [selected, setSelected] = useState<WebhookDelivery | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function handleRetry(id: string) {
    try {
      await retry.mutateAsync(id);
      setNotice("Retry delivery queued");
    } catch {
      setNotice("Retry failed");
    }
  }

  return (
    <div>
      <div className="page-header">
        <h2>Delivery History</h2>
      </div>
      {notice && <p className="notice-banner">{notice}</p>}
      <div className="filters">
        <label>
          <span className="field-label">Filter by subscription</span>
          <select value={subscriptionId} onChange={(e) => setSubscriptionId(e.target.value)}>
            <option value="">All subscriptions</option>
            {subs?.data.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        </label>
      </div>

      {selected && (
        <div className="detail-panel">
          <div className="detail-panel-header">
            <h3>Delivery Detail</h3>
            <button type="button" className="small-btn" onClick={() => setSelected(null)}>Close</button>
          </div>
          <dl className="detail-list">
            <dt>Event Type</dt><dd>{selected.event_type}</dd>
            <dt>Status</dt><dd><StatusBadge status={selected.status} /></dd>
            <dt>HTTP Status</dt><dd>{selected.http_status ?? "N/A"}</dd>
            <dt>Error</dt><dd>{selected.error_message ?? "None"}</dd>
            <dt>Triggered</dt><dd>{new Date(selected.triggered_at).toLocaleString()}</dd>
            <dt>Delivered</dt><dd>{selected.delivered_at ? new Date(selected.delivered_at).toLocaleString() : "Not delivered"}</dd>
          </dl>
          <h4>Payload</h4>
          <pre className="payload-pre">{JSON.stringify(selected.payload, null, 2)}</pre>
          {selected.response_body && (
            <>
              <h4>Response</h4>
              <pre className="payload-pre">{selected.response_body}</pre>
            </>
          )}
        </div>
      )}

      {isLoading && <p>Loading...</p>}
      {!isLoading && (
        <table className="data-table">
          <thead>
            <tr>
              <th>Event</th>
              <th>Status</th>
              <th>HTTP</th>
              <th>Attempt</th>
              <th>Triggered</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {data?.data.map((d) => (
              <DeliveryRow
                key={d.id}
                d={d}
                onRetry={handleRetry}
                onSelect={setSelected}
              />
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
