import { useState } from "react";
import { useAuditLog } from "../../api/inventory";
import type { AuditAction } from "../../api/types-inventory";

const ACTION_OPTIONS: AuditAction[] = ["CREATE", "UPDATE", "DELETE", "TRANSACTION", "LOGIN", "PASSWORD_CHANGE"];

export function AuditLog() {
  const [action, setAction]     = useState<AuditAction | "">("");
  const [collection, setCollection] = useState("");

  const { data, isLoading, error } = useAuditLog({
    action:     action     || undefined,
    collection: collection || undefined,
  });

  return (
    <div>
      <div className="page-header">
        <h1>Audit Log</h1>
      </div>

      <div className="filters">
        <label>
          <span className="field-label">Action</span>
          <select value={action} onChange={(e) => setAction(e.target.value as AuditAction | "")}>
            <option value="">All actions</option>
            {ACTION_OPTIONS.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
        </label>
        <label>
          <span className="field-label">Collection</span>
          <select value={collection} onChange={(e) => setCollection(e.target.value)}>
            <option value="">All</option>
            <option value="items">items</option>
            <option value="transactions">transactions</option>
            <option value="users">users</option>
          </select>
        </label>
      </div>

      {isLoading ? (
        <div>Loading...</div>
      ) : error ? (
        <div className="error-box">Failed to load: {error instanceof Error ? error.message : String(error)}</div>
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th>Action</th><th>Collection</th><th>Doc ID</th>
              <th>User</th><th>Role</th><th>When</th>
            </tr>
          </thead>
          <tbody>
            {(data?.data ?? []).length === 0 ? (
              <tr><td colSpan={6} className="muted center">No audit entries.</td></tr>
            ) : (
              (data?.data ?? []).map((log) => (
                <tr key={log._id}>
                  <td>
                    <span className={`badge ${actionBadge(log.action)}`}>{log.action}</span>
                  </td>
                  <td className="small">{log.collection}</td>
                  <td className="mono small">{log.docId || <span className="muted">—</span>}</td>
                  <td className="small">{log.userName}</td>
                  <td className="small">{log.userRole || <span className="muted">—</span>}</td>
                  <td className="small">{new Date(log.ts).toLocaleString()}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      )}
    </div>
  );
}

function actionBadge(action: string): string {
  if (action === "CREATE")      return "badge-active";
  if (action === "DELETE")      return "badge-cancelled";
  if (action === "TRANSACTION") return "badge-running";
  return "";
}
