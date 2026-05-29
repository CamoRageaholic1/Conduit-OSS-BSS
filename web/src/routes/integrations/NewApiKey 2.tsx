import { useState } from "react";
import { useNavigate } from "react-router-dom";

import { useCreateApiKey } from "../../api/hooks";
import type { ApiKeyCreateResponse } from "../../api/types";

const AVAILABLE_SCOPES = [
  "tickets:read",
  "accounts:read",
  "dispatch:read",
];

export function NewApiKey() {
  const navigate = useNavigate();
  const create = useCreateApiKey();

  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<string[]>([]);
  const [expiresAt, setExpiresAt] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ApiKeyCreateResponse | null>(null);
  const [copied, setCopied] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (scopes.length === 0) { setError("Select at least one scope"); return; }
    try {
      const res = await create.mutateAsync({
        name,
        scopes,
        expires_at: expiresAt || undefined,
        notes: notes || undefined,
      });
      setResult(res);
    } catch {
      setError("Failed to create API key");
    }
  }

  function toggleScope(s: string) {
    setScopes((prev) =>
      prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s],
    );
  }

  function handleCopy() {
    if (!result) return;
    navigator.clipboard.writeText(result.plaintext_token);
    setCopied(true);
  }

  if (result) {
    return (
      <div>
        <h2>API Key Created</h2>
        <p className="warning-banner">
          This token is shown only once. Copy it now and store it securely.
        </p>
        <div className="copy-once-chip">
          <code>{result.plaintext_token}</code>
          <button type="button" className="small-btn" onClick={handleCopy}>
            {copied ? "Copied!" : "Copy"}
          </button>
        </div>
        <button type="button" className="small-btn" onClick={() => navigate("/integrations/api-keys")}>
          Done
        </button>
      </div>
    );
  }

  return (
    <div>
      <h2>New API Key</h2>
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
        <fieldset>
          <legend className="field-label">Scopes</legend>
          {AVAILABLE_SCOPES.map((s) => (
            <label key={s} className="checkbox-label">
              <input
                type="checkbox"
                checked={scopes.includes(s)}
                onChange={() => toggleScope(s)}
              />
              {s}
            </label>
          ))}
        </fieldset>
        <label>
          <span className="field-label">Expires At (optional)</span>
          <input
            type="datetime-local"
            value={expiresAt}
            onChange={(e) => setExpiresAt(e.target.value)}
          />
        </label>
        <label>
          <span className="field-label">Notes</span>
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={3}
          />
        </label>
        <button type="submit" className="primary-btn" disabled={create.isPending}>
          {create.isPending ? "Creating..." : "Create API Key"}
        </button>
      </form>
    </div>
  );
}
