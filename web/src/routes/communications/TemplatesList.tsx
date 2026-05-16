import { useState } from "react";
import { Link } from "react-router-dom";

import { useCommunicationTemplates, useDeleteTemplate } from "../../api/hooks";
import type { CommunicationTemplate, CommunicationChannelV2 } from "../../api/types";

export function TemplatesList() {
  const [channel, setChannel] = useState<string>("");
  const [activeFilter, setActiveFilter] = useState<string>("");

  const { data, isLoading, error } = useCommunicationTemplates({
    channel: (channel as CommunicationChannelV2) || undefined,
    active: activeFilter === "" ? undefined : activeFilter === "true",
  });

  const deleteTemplate = useDeleteTemplate();

  function handleSoftDelete(id: string) {
    if (confirm("Deactivate this template?")) {
      deleteTemplate.mutate({ id });
    }
  }

  return (
    <div>
      <div className="page-header">
        <h1>Communication Templates</h1>
        <Link to="/communications/templates/new" className="primary-link">+ New template</Link>
      </div>

      <div className="filters">
        <label>
          <span className="field-label">Channel</span>
          <select value={channel} onChange={(e) => setChannel(e.target.value)}>
            <option value="">All channels</option>
            <option value="email">email</option>
            <option value="sms">sms</option>
            <option value="webhook">webhook</option>
          </select>
        </label>
        <label>
          <span className="field-label">Status</span>
          <select value={activeFilter} onChange={(e) => setActiveFilter(e.target.value)}>
            <option value="">All</option>
            <option value="true">Active</option>
            <option value="false">Inactive</option>
          </select>
        </label>
      </div>

      {isLoading ? (
        <div>Loading...</div>
      ) : error ? (
        <div className="error-box">Failed to load templates</div>
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th>Key</th>
              <th>Channel</th>
              <th>Subject</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {(data?.data ?? []).map((t: CommunicationTemplate) => (
              <tr key={t.id} className="row-link">
                <td className="mono small">
                  <Link to={`/communications/templates/${t.id}`} className="row-link-anchor">
                    {t.key}
                  </Link>
                </td>
                <td>
                  <span className={`badge badge-${t.channel}`}>{t.channel}</span>
                </td>
                <td className="small">{t.subject ?? <span className="muted">—</span>}</td>
                <td>
                  <span className={`badge badge-${t.is_active ? "active" : "inactive"}`}>
                    {t.is_active ? "active" : "inactive"}
                  </span>
                </td>
                <td>
                  {t.is_active && (
                    <button
                      type="button"
                      className="small-btn"
                      onClick={() => handleSoftDelete(t.id)}
                    >
                      Deactivate
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
