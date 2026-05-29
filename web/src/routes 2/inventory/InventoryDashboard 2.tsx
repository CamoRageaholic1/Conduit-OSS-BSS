import { Link } from "react-router-dom";
import { useInventoryDashboard } from "../../api/inventory";

function formatDate(iso: string): string {
  try { return new Date(iso).toLocaleString(); }
  catch { return iso; }
}

export function InventoryDashboard() {
  const { data, isLoading, error } = useInventoryDashboard();

  return (
    <div>
      <div className="page-header">
        <h1>Inventory</h1>
        <Link to="/inventory/items" className="primary-link">View all items</Link>
      </div>

      {isLoading ? (
        <div>Loading...</div>
      ) : error ? (
        <ErrorBox error={error} />
      ) : (
        <>
          <div className="card-grid">
            <div className="dash-card">
              <div className="dash-card-title">Total Items</div>
              <div className="dash-card-value">{data?.data.totalItems ?? 0}</div>
            </div>
            <div className="dash-card">
              <div className="dash-card-title">Low / Out of Stock</div>
              <div
                className="dash-card-value"
                style={{ color: (data?.data.lowStockItems ?? 0) > 0 ? "var(--bad)" : "var(--good)" }}
              >
                {data?.data.lowStockItems ?? 0}
              </div>
            </div>
          </div>

          <h2>Recent Transactions</h2>
          {data?.data.recentTransactions.length === 0 ? (
            <p className="muted">No transactions yet.</p>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Type</th>
                  <th>Item ID</th>
                  <th>Qty</th>
                  <th>Personnel</th>
                  <th>When</th>
                </tr>
              </thead>
              <tbody>
                {data?.data.recentTransactions.map((tx) => (
                  <tr key={tx.id}>
                    <td>
                      <span className={`badge ${tx.type === "IN" ? "badge-active" : "badge-running"}`}>
                        {tx.type}
                      </span>
                    </td>
                    <td className="mono small">{tx.itemId}</td>
                    <td>{tx.qty}</td>
                    <td>{tx.personnel || <span className="muted">—</span>}</td>
                    <td className="small">{formatDate(tx.ts)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <div style={{ marginTop: "1.5rem", display: "flex", gap: "0.75rem" }}>
            <Link to="/inventory/transactions" className="primary-link">All transactions</Link>
            <Link to="/inventory/audit" className="primary-link" style={{ background: "var(--panel-2)", color: "var(--text)" }}>
              Audit log
            </Link>
          </div>
        </>
      )}
    </div>
  );
}

function ErrorBox({ error }: { error: unknown }) {
  const msg = error instanceof Error ? error.message : String(error);
  return <div className="error-box">Failed to load: {msg}</div>;
}
