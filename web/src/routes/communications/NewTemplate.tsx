import { useState } from "react";
import { useNavigate } from "react-router-dom";

import { useCreateTemplate } from "../../api/hooks";
import type { CommunicationChannelV2 } from "../../api/types";

export function NewTemplate() {
  const navigate = useNavigate();
  const createTemplate = useCreateTemplate();

  const [key, setKey] = useState("");
  const [channel, setChannel] = useState<CommunicationChannelV2>("email");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    createTemplate.mutate(
      {
        key,
        channel,
        subject: subject || null,
        body,
        description: description || null,
      },
      {
        onSuccess: (res) => {
          navigate(`/communications/templates/${res.data.id}`);
        },
        onError: (err: unknown) => {
          setError(err instanceof Error ? err.message : "Failed to create template");
        },
      },
    );
  }

  return (
    <div>
      <div className="page-header">
        <h1>New Communication Template</h1>
      </div>

      <form onSubmit={handleSubmit} style={{ maxWidth: "600px" }}>
        {error && <div className="error-box">{error}</div>}

        <label className="field-block">
          <span className="field-label">Key *</span>
          <input
            type="text"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            placeholder="e.g. dunning.reminder"
            required
            pattern="^[a-z0-9._-]+"
            className="full-width-input"
          />
          <span className="help-text">Lowercase letters, numbers, dots, hyphens, underscores.</span>
        </label>

        <label className="field-block">
          <span className="field-label">Channel *</span>
          <select value={channel} onChange={(e) => setChannel(e.target.value as CommunicationChannelV2)}>
            <option value="email">email</option>
            <option value="sms">sms</option>
            <option value="webhook">webhook</option>
          </select>
        </label>

        {channel === "email" && (
          <label className="field-block">
            <span className="field-label">Subject</span>
            <input
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Use {{variable}} for dynamic content"
              className="full-width-input"
            />
          </label>
        )}

        <label className="field-block">
          <span className="field-label">Body *</span>
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={10}
            required
            placeholder={"Use {{customer_name}}, {{account_number}}, {{support_email}}, etc."}
            className="full-width-input mono-textarea"
          />
        </label>

        <label className="field-block">
          <span className="field-label">Description</span>
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Internal description for this template"
            className="full-width-input"
          />
        </label>

        <div className="form-actions">
          <button type="submit" className="primary-btn" disabled={createTemplate.isPending}>
            Create template
          </button>
          <button
            type="button"
            className="ghost-btn"
            onClick={() => navigate("/communications/templates")}
          >
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
