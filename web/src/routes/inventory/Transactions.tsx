import { useState } from "react";
import { useTransactions, useCreateTransaction } from "../../api/inventory";
import type { CreateTransactionInput } from "../../api/types-inventory";

export function Transactions() {
  const [itemId, setItemId] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [form, setForm]     = useState<CreateTransactionInput>({
    itemId: "", type: "OUT", qty: 1,
  });

  const { data, isLoading, error } = useTransactions(itemId || undefined);
  const createTx = useCreateTransaction();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    await createTx.mutateAsync(form);
    setForm({ itemId: "", type: "OUT", qty: 1 });
    setShowForm(false);
  }

  return (
    <div>
      <div className="page-header">
        <h1>Transactions</h1>
        <button type="button" className="primary" onClick={() => setShowForm((v) => !v)}>
          {showForm ? "Cancel" : "+ Log transaction"}
        </button>
      </div>

      {showForm && (
        <form onSubmit={submit} className="form" style={{ marginBottom: "1.5rem" }}>
          <fieldset>
            <legend>New Transaction</legend>
            <div className="row-3">
              <div className="field">
                <span className="field-label">Item ID</span>
                <input
                  required
                  value={form.itemId}
                  onChange={(e) => setForm({ ...form, itemId: e.target.value })}
                  placeholder="Item ID from inventory"
                />
              </div>
              <div className="field">
                <span className="field-label">Type</span>
                <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as "IN" | "OUT" })}>
                  <option value="OUT">OUT (check-out)</option>
                  <option value="IN">IN (check-in)</option>
                </select>
              </div>
              <div className="field">
                <span className="field-label">Qty</span>
                <input
                  type="number"
                  min="1"
                  required
                  value={form.qty}
                  onChange={(e) => setForm({ ...form, qty: Number(e.target.value) })}
                />
              </div>
            </div>
            <div className="row-2">
              <div className="field">
                <span className="field-label">Personnel</span>
                <input value={form.personnel ?? ""} onChange={(e) => setForm({ ...form, personnel: e.target.value })} />
              </div>
              <div className="field">
                <span className="field-label">Job Site</span>
                <input value={form.jobSite ?? ""} onChange={(e) => setForm({ ...form, jobSite: e.target.value })} />
              </div>
            </div>
            <div className="field">
              <span className="field-label">Notes</span>
              <input value={form.notes ?? ""} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </div>
            {createTx.error && (
              <div className="error-box">{String(createTx.error)}</div>
            )}
            <div>
              <button type="submit" className="primary" disabled={createTx.isPending}>
                {createTx.isPending ? "Saving..." : "Log Transaction"}
              </button>
            </div>
          </fieldset>
        </form>
      )}

      <div className="filters">
        <label>
          <span className="field-label">Filter by Item ID</span>
          <input
            type="text"
            value={itemId}
            onChange={(e) => setItemId(e.target.value)}
            placeholder="Leave blank for all"
          />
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
              <th>Type</th><th>Item ID</th><th>SKU</th><th>Qty</th>
              <th>Personnel</th><th>Job Site</th><th>Notes</th><th>When</th>
            </tr>
          </thead>
          <tbody>
            {(data?.data ?? []).length === 0 ? (
              <tr><td colSpan={8} className="muted center">No transactions.</td></tr>
            ) : (
              (data?.data ?? []).map((tx) => (
                <tr key={tx.id}>
                  <td>
                    <span className={`badge ${tx.type === "IN" ? "badge-active" : "badge-running"}`}>{tx.type}</span>
                  </td>
                  <td className="mono small">{tx.itemId}</td>
                  <td className="mono small">{tx.sku || <span className="muted">—</span>}</td>
                  <td>{tx.qty}</td>
                  <td>{tx.personnel || <span className="muted">—</span>}</td>
                  <td>{tx.jobSite  || <span className="muted">—</span>}</td>
                  <td>{tx.notes   || <span className="muted">—</span>}</td>
                  <td className="small">{new Date(tx.ts).toLocaleString()}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      )}
    </div>
  );
}
