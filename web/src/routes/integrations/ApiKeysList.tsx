import { useState } from "react";
import { Link } from "react-router-dom";

import { useApiKeys, useRevokeApiKey, useDeleteApiKey } from "../../api/hooks";
import type { ApiKey } from "../../api/types";

function ApiKeyRow({ k, onRevoke, onDelete }: {
  k: ApiKey;
  onRevoke: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const isRevoked = !!k.revoked_at;
  return (
    <tr>
      <td><Link to={`/integrations/api-keys/${k.id}`}>{k.name}</Link></td>
      <td><code>{k.prefix}...</code></td>
      <td>{k.scopes.join(", ")}</td>
      <td>{k.last_used_at ? new Date(k.last_used_at).toLocaleString() : "Never"}</td>
      <td>{isRevoked ? <span className="badge badge-cancelled">Revoked</span> : <span className="badge badge-active">Active</span>}</td>
      <td>
        {!isRevoked && (
          <button
            type="button"
            className="small-btn"
            onClick={() => onRevoke(k.id)}
          >
            Revoke
          </button>
        )}
        {isRevoked && (
          <button
            type="button"
            className="small-btn"
            onClick={() => onDelete(k.id)}
          >
            Delete
          </button>
        )}
      </td>
    </tr>
  );
}

export function ApiKeysList() {
  const { data, isLoading } = useApiKeys();
  const revoke = useRevokeApiKey();
  const del = useDeleteApiKey();
  const [error, setError] = useState<string | null>(null);

  async function handleRevoke(id: string) {
    try { await revoke.mutateAsync(id); }
    catch { setError("Failed to revoke key"); }
  }

  async function handleDelete(id: string) {
    if (!confirm("Permanently delete this revoked key?")) return;
    try { await del.mutateAsync(id); }
    catch { setError("Failed to delete key"); }
  }

  return (
    <div>
      <div className="page-header">
        <h2>API Keys</h2>
        <Link to="/integrations/api-keys/new" className="primary-link">+ New API Key</Link>
      </div>
      {error && <p className="error-banner">{error}</p>}
      {isLoading && <p>Loading...</p>}
      {!isLoading && (
        <table className="data-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Prefix</th>
              <th>Scopes</th>
              <th>Last Used</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {data?.data.map((k) => (
              <ApiKeyRow key={k.id} k={k} onRevoke={handleRevoke} onDelete={handleDelete} />
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
