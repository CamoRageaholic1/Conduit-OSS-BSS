import { useState } from "react";

import { useFees, useCreateFee, usePatchFee } from "../../api/hooks";
import { formatCents } from "./formatCents";

export function Fees() {
  const { data, isLoading } = useFees();
  const create = useCreateFee();
  const patch = usePatchFee();

  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [feeType, setFeeType] = useState("activation");
  const [amountDollars, setAmountDollars] = useState("");
  const [isTaxable, setIsTaxable] = useState(true);
  const [editId, setEditId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editAmount, setEditAmount] = useState("");
  const [editActive, setEditActive] = useState(true);

  const fees = data?.data ?? [];

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const cents = Math.round(parseFloat(amountDollars) * 100);
    await create.mutateAsync({ name, fee_type: feeType, amount_cents: cents, is_taxable: isTaxable });
    setName("");
    setAmountDollars("");
    setFeeType("activation");
    setShowForm(false);
  }

  function startEdit(id: string, nm: string, cents: number, active: boolean) {
    setEditId(id);
    setEditName(nm);
    setEditAmount((cents / 100).toFixed(2));
    setEditActive(active);
  }

  async function handlePatch(e: React.FormEvent) {
    e.preventDefault();
    if (!editId) return;
    await patch.mutateAsync({
      id: editId,
      patch: {
        name: editName,
        amount_cents: Math.round(parseFloat(editAmount) * 100),
        is_active: editActive,
      },
    });
    setEditId(null);
  }

  return (
    <div style={{ marginTop: "1rem" }}>
      <div className="page-header">
        <span />
        <button
          type="button"
          className="primary"
          onClick={() => setShowForm(!showForm)}
        >
          {showForm ? "Cancel" : "+ New Fee"}
        </button>
      </div>

      {showForm && (
        <form onSubmit={handleCreate} className="catalog-inline-form">
          <input
            placeholder="Name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
          <input
            placeholder="Type (e.g. activation)"
            value={feeType}
            onChange={(e) => setFeeType(e.target.value)}
            required
          />
          <input
            placeholder="Amount (dollars)"
            type="number"
            min="0"
            step="0.01"
            value={amountDollars}
            onChange={(e) => setAmountDollars(e.target.value)}
            required
            style={{ width: 140 }}
          />
          <label className="field-inline">
            <input
              type="checkbox"
              checked={isTaxable}
              onChange={(e) => setIsTaxable(e.target.checked)}
            />
            <span className="field-label">Taxable</span>
          </label>
          <button type="submit" className="primary" disabled={create.isPending}>
            Save
          </button>
        </form>
      )}

      {isLoading ? (
        <p className="muted">Loading...</p>
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Type</th>
              <th>Amount</th>
              <th>Taxable</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {fees.map((f) => (
              <tr key={f.id}>
                {editId === f.id ? (
                  <td colSpan={6}>
                    <form onSubmit={handlePatch} style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                      <input
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        required
                        style={{ maxWidth: 200 }}
                      />
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={editAmount}
                        onChange={(e) => setEditAmount(e.target.value)}
                        style={{ width: 100 }}
                      />
                      <label className="field-inline">
                        <input
                          type="checkbox"
                          checked={editActive}
                          onChange={(e) => setEditActive(e.target.checked)}
                        />
                        <span className="field-label">Active</span>
                      </label>
                      <button type="submit" className="primary" disabled={patch.isPending}>
                        Save
                      </button>
                      <button type="button" className="secondary" onClick={() => setEditId(null)}>
                        Cancel
                      </button>
                    </form>
                  </td>
                ) : (
                  <>
                    <td>{f.name}</td>
                    <td className="muted">{f.fee_type}</td>
                    <td>{formatCents(f.amount_cents)}</td>
                    <td className="muted">{f.is_taxable ? "yes" : "no"}</td>
                    <td>
                      <span className={`badge badge-${f.is_active ? "active" : "inactive"}`}>
                        {f.is_active ? "active" : "inactive"}
                      </span>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="small-btn"
                        onClick={() => startEdit(f.id, f.name, f.amount_cents, f.is_active)}
                      >
                        Edit
                      </button>
                    </td>
                  </>
                )}
              </tr>
            ))}
            {fees.length === 0 && (
              <tr>
                <td colSpan={6} className="muted center">No fees yet</td>
              </tr>
            )}
          </tbody>
        </table>
      )}
    </div>
  );
}
