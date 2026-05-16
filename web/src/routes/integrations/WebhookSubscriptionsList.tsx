import { useState } from "react";
import { Link } from "react-router-dom";

import {
  useWebhookSubscriptions,
  usePatchWebhookSubscription,
  useDeleteWebhookSubscription,
  useTestWebhookDelivery,
} from "../../api/hooks";
import type { WebhookSubscription } from "../../api/types";

function SubscriptionRow({ sub, onToggle, onDelete, onTest }: {
  sub: WebhookSubscription;
  onToggle: (id: string, active: boolean) => void;
  onDelete: (id: string) => void;
  onTest: (id: string) => void;
}) {
  return (
    <tr>
      <td><Link to={`/integrations/webhooks/${sub.id}`}>{sub.name}</Link></td>
      <td><code className="url-cell">{sub.url}</code></td>
      <td>{sub.event_types.join(", ")}</td>
      <td>
        <span className={`badge badge-${sub.is_active ? "active" : "cancelled"}`}>
          {sub.is_active ? "Active" : "Inactive"}
        </span>
      </td>
      <td>
        <button
          type="button"
          className="small-btn"
          onClick={() => onToggle(sub.id, !sub.is_active)}
        >
          {sub.is_active ? "Disable" : "Enable"}
        </button>
        <button
          type="button"
          className="small-btn"
          onClick={() => onTest(sub.id)}
        >
          Test
        </button>
        <button
          type="button"
          className="small-btn"
          onClick={() => onDelete(sub.id)}
        >
          Delete
        </button>
      </td>
    </tr>
  );
}

export function WebhookSubscriptionsList() {
  const { data, isLoading } = useWebhookSubscriptions();
  const patch = usePatchWebhookSubscription();
  const del = useDeleteWebhookSubscription();
  const test = useTestWebhookDelivery();
  const [notice, setNotice] = useState<string | null>(null);

  async function handleToggle(id: string, active: boolean) {
    try {
      await patch.mutateAsync({ id, patch: { is_active: active } });
    } catch {
      setNotice("Failed to update subscription");
    }
  }

  async function handleDelete(id: string) {
    if (!confirm("Delete this webhook subscription and all its delivery history?")) return;
    try { await del.mutateAsync(id); }
    catch { setNotice("Failed to delete subscription"); }
  }

  async function handleTest(id: string) {
    try {
      const res = await test.mutateAsync(id);
      setNotice(`Test delivery sent. Status: ${res.data.status} (HTTP ${res.data.http_status ?? "N/A"})`);
    } catch {
      setNotice("Test delivery failed");
    }
  }

  return (
    <div>
      <div className="page-header">
        <h2>Webhook Subscriptions</h2>
        <Link to="/integrations/webhooks/new" className="primary-link">+ New Webhook</Link>
      </div>
      {notice && <p className="notice-banner">{notice}</p>}
      {isLoading && <p>Loading...</p>}
      {!isLoading && (
        <table className="data-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>URL</th>
              <th>Events</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {data?.data.map((sub) => (
              <SubscriptionRow
                key={sub.id}
                sub={sub}
                onToggle={handleToggle}
                onDelete={handleDelete}
                onTest={handleTest}
              />
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
