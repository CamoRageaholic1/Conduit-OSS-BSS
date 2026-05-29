import { useState } from "react";
import { Link } from "react-router-dom";

import { useCommunicationSends } from "../../api/hooks";
import type { CommunicationSend } from "../../api/types";

export function SendsHistory() {
  const [templateKey, setTemplateKey] = useState("");
  const [channel, setChannel] = useState("");
  const [status, setStatus] = useState("");

  const { data, isLoading, error } = useCommunicationSends({
    template_key: templateKey || undefined,
    channel: channel as any || undefined,
    status: status || undefined,
  });

  return (
    <div>
      <div className="page-header">
        <h1>Communications</h1>
        <Link to="/communications/templates" className="primary-link">Templates</Link>
      </div>

      <div className="filters">
        <label>
          <span className="field-label">Template key</span>
          <input
            type="text"
            value={templateKey}
            onChange={(e) => setTemplateKey(e.target.value)}
            placeholder="dunning.reminder"
            className="filter-input"
          />
        </label>
        <label>
          <span className="field-label">Channel</span>
          <select value={channel} onChange={(e) => setChannel(e.target.value)}>
            <option value="">All</option>
            <option value="email">email</option>
            <option value="sms">sms</option>
            <option value="webhook">webhook</option>
          </select>
        </label>
        <label>
          <span className="field-label">Status</span>
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All</option>
            <option value="simulated">simulated</option>
            <option value="sent">sent</option>
            <option value="failed">failed</option>
            <option value="pending">pending</option>
          </select>
        </label>
      </div>

      {isLoading ? (
        <div>Loading...</div>
      ) : error ? (
        <div className="error-box">Failed to load send history</div>
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th>Time</th>
              <th>Template</th>
              <th>Channel</th>
              <th>To</th>
              <th>Status</th>
              <th>Transport</th>
              <th>Triggered by</th>
            </tr>
          </thead>
          <tbody>
            {(data?.data ?? []).map((s: CommunicationSend) => (
              <tr key={s.id} className="row-link">
                <td className="small mono">{new Date(s.triggered_at).toLocaleString()}</td>
                <td className="small mono">{s.template_key ?? <span className="muted">—</span>}</td>
                <td>
                  <span className={`badge badge-${s.channel}`}>{s.channel}</span>
                </td>
                <td className="small">{s.to_address}</td>
                <td>
                  <span className={`badge badge-${s.status}`}>{s.status}</span>
                </td>
                <td className="small mono">{s.transport}</td>
                <td className="small">{s.triggered_by}</td>
              </tr>
            ))}
            {data?.data?.length === 0 && (
              <tr>
                <td colSpan={7} className="muted" style={{ textAlign: "center" }}>
                  No sends matching these filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      )}
    </div>
  );
}
