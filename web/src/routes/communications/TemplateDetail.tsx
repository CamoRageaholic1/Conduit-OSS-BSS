import { useState, useEffect } from "react";
import { useParams, useNavigate } from "react-router-dom";

import {
  useCommunicationTemplate,
  usePatchTemplate,
  usePreviewCommunication,
} from "../../api/hooks";

// Extract {{var}} names from a template body string.
function extractVars(body: string): string[] {
  const matches = body.match(/\{\{(\w+)\}\}/g) ?? [];
  return [...new Set(matches.map((m) => m.slice(2, -2)))];
}

// Sample context for preview pane (provides reasonable defaults).
const SAMPLE_CONTEXT: Record<string, string> = {
  customer_name: "Jane Smith",
  account_number: "ACC-2024-000123",
  invoice_total: "89.99",
  due_date: "2025-01-15",
  support_email: "support@example.com",
  bills_from_name: "Example ISP",
  ticket_number: "TKT-202501-000042",
  ticket_subject: "Internet not working",
  reset_link: "https://portal.example.com/reset?token=abc123",
};

export function TemplateDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { data, isLoading } = useCommunicationTemplate(id);
  const patchTemplate = usePatchTemplate();
  const previewComm = usePreviewCommunication();

  const template = data?.data;

  const [body, setBody] = useState("");
  const [subject, setSubject] = useState<string>("");
  const [isActive, setIsActive] = useState(true);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (template) {
      setBody(template.body);
      setSubject(template.subject ?? "");
      setIsActive(template.is_active);
    }
  }, [template]);

  // Re-run preview whenever body/subject change
  useEffect(() => {
    if (!id || !body) return;
    previewComm.mutate({
      template_key: template?.key ?? "",
      context: SAMPLE_CONTEXT,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [body, subject]);

  function handleSave() {
    if (!id) return;
    patchTemplate.mutate(
      { id, patch: { body, subject: subject || null, is_active: isActive } },
      {
        onSuccess: () => {
          setSaved(true);
          setTimeout(() => setSaved(false), 2000);
        },
      },
    );
  }

  if (isLoading) return <div>Loading...</div>;
  if (!template) return <div className="error-box">Template not found.</div>;

  const detectedVars = extractVars(body);
  const previewResult = previewComm.data?.data;

  return (
    <div>
      <div className="page-header">
        <h1>
          Template: <span className="mono">{template.key}</span>
        </h1>
        <button type="button" className="primary-btn" onClick={handleSave} disabled={patchTemplate.isPending}>
          {saved ? "Saved" : "Save"}
        </button>
      </div>

      <div className="detail-grid">
        <div>
          <label className="field-block">
            <span className="field-label">Channel</span>
            <span className="mono">{template.channel}</span>
          </label>

          <label className="field-block">
            <span className="field-label">Status</span>
            <select
              value={isActive ? "true" : "false"}
              onChange={(e) => setIsActive(e.target.value === "true")}
            >
              <option value="true">Active</option>
              <option value="false">Inactive</option>
            </select>
          </label>

          {template.channel === "email" && (
            <label className="field-block">
              <span className="field-label">Subject</span>
              <input
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                className="full-width-input"
              />
            </label>
          )}

          <label className="field-block">
            <span className="field-label">Body</span>
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={14}
              className="full-width-input mono-textarea"
            />
          </label>

          {detectedVars.length > 0 && (
            <div className="help-text">
              <strong>Variables detected:</strong>{" "}
              {detectedVars.map((v) => (
                <code key={v} className="var-chip">
                  {`{{${v}}}`}
                </code>
              ))}
            </div>
          )}
        </div>

        <div>
          <h3>Preview (sample data)</h3>
          {previewResult ? (
            <div className="preview-pane">
              {previewResult.subject && (
                <div className="preview-subject">
                  <strong>Subject:</strong> {previewResult.subject}
                </div>
              )}
              <pre className="preview-body">{previewResult.body}</pre>
            </div>
          ) : (
            <div className="muted">Preview updates as you type...</div>
          )}
        </div>
      </div>

      <div style={{ marginTop: "1rem" }}>
        <button
          type="button"
          className="ghost-btn"
          onClick={() => navigate("/communications/templates")}
        >
          Back to list
        </button>
      </div>
    </div>
  );
}
