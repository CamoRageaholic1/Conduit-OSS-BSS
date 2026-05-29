import { useState } from "react";

import {
  useCommunicationTemplates,
  usePreviewCommunication,
  useSendCommunication,
} from "../../api/hooks";
import type { CommunicationTemplate } from "../../api/types";

interface Props {
  accountId?: string;
  prefillTo?: string;
  onClose: () => void;
  onSent?: () => void;
}

// Extract {{var}} names from a body string.
function extractVars(body: string): string[] {
  const matches = body.match(/\{\{(\w+)\}\}/g) ?? [];
  return [...new Set(matches.map((m) => m.slice(2, -2)))];
}

export function SendDialog({ accountId, prefillTo, onClose, onSent }: Props) {
  const { data: templatesData } = useCommunicationTemplates({ active: true });
  const previewComm = usePreviewCommunication();
  const sendComm = useSendCommunication();

  const [selectedKey, setSelectedKey] = useState("");
  const [to, setTo] = useState(prefillTo ?? "");
  const [context, setContext] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  const templates = templatesData?.data ?? [];
  const selectedTemplate = templates.find((t: CommunicationTemplate) => t.key === selectedKey);
  const detectedVars = selectedTemplate
    ? extractVars([selectedTemplate.subject ?? "", selectedTemplate.body].join(" "))
    : [];

  function handleVarChange(varName: string, value: string) {
    setContext((prev) => ({ ...prev, [varName]: value }));
  }

  function handlePreview() {
    if (!selectedKey) return;
    previewComm.mutate({ template_key: selectedKey, context, to });
  }

  function handleSend() {
    if (!selectedKey || !to) return;
    setError(null);
    sendComm.mutate(
      { template_key: selectedKey, context, to, account_id: accountId },
      {
        onSuccess: () => {
          setSent(true);
          onSent?.();
          setTimeout(onClose, 1500);
        },
        onError: (err: unknown) => {
          setError(err instanceof Error ? err.message : "Send failed");
        },
      },
    );
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-box" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>Send Communication</h2>
          <button type="button" className="close-btn" onClick={onClose}>x</button>
        </div>

        {sent ? (
          <div className="success-box">Message queued successfully.</div>
        ) : (
          <>
            {error && <div className="error-box">{error}</div>}

            <label className="field-block">
              <span className="field-label">Template</span>
              <select
                value={selectedKey}
                onChange={(e) => {
                  setSelectedKey(e.target.value);
                  setContext({});
                  previewComm.reset();
                }}
              >
                <option value="">Select a template...</option>
                {templates.map((t: CommunicationTemplate) => (
                  <option key={t.id} value={t.key}>
                    {t.key} ({t.channel})
                  </option>
                ))}
              </select>
            </label>

            <label className="field-block">
              <span className="field-label">To (email or phone)</span>
              <input
                type="text"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                placeholder="recipient@example.com"
                className="full-width-input"
              />
            </label>

            {detectedVars.length > 0 && (
              <div>
                <span className="field-label">Template variables</span>
                {detectedVars.map((v) => (
                  <label key={v} className="field-block">
                    <span className="field-label">
                      <code>{`{{${v}}}`}</code>
                    </span>
                    <input
                      type="text"
                      value={context[v] ?? ""}
                      onChange={(e) => handleVarChange(v, e.target.value)}
                      className="full-width-input"
                    />
                  </label>
                ))}
              </div>
            )}

            {previewComm.data?.data && (
              <div className="preview-pane" style={{ marginTop: "1rem" }}>
                {previewComm.data.data.subject && (
                  <div className="preview-subject">
                    <strong>Subject:</strong> {previewComm.data.data.subject}
                  </div>
                )}
                <pre className="preview-body" style={{ maxHeight: "200px", overflow: "auto" }}>
                  {previewComm.data.data.body}
                </pre>
              </div>
            )}

            <div className="form-actions">
              <button
                type="button"
                className="ghost-btn"
                onClick={handlePreview}
                disabled={!selectedKey || previewComm.isPending}
              >
                Preview
              </button>
              <button
                type="button"
                className="primary-btn"
                onClick={handleSend}
                disabled={!selectedKey || !to || sendComm.isPending}
              >
                {sendComm.isPending ? "Sending..." : "Send"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
