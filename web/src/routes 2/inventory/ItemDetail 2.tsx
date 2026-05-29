import { useState } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import { useItem, usePatchItem, useDeleteItem, useTransactions } from "../../api/inventory";
import type { PatchItemInput } from "../../api/types-inventory";

export function ItemDetail() {
  const { category = "", id = "" } = useParams<{ category: string; id: string }>();
  const navigate = useNavigate();

  const { data, isLoading, error } = useItem(category, id);
  const { data: txData }           = useTransactions(id);
  const patchItem                  = usePatchItem(category, id);
  const deleteItem                 = useDeleteItem(category, id);

  const [editing, setEditing] = useState(false);
  const [form, setForm]       = useState<PatchItemInput>({});

  const item = data?.data;

  function startEdit() {
    if (!item) return;
    setForm({
      name: item.name, sku: item.sku, qty: item.qty, unit: item.unit,
      minStock: item.minStock, location: item.location, notes: item.notes,
      model: item.model, manufacturer: item.manufacturer,
      serialNumber: item.serialNumber, assignedTo: item.assignedTo, jobSite: item.jobSite,
    });
    setEditing(true);
  }

  async function saveEdit() {
    await patchItem.mutateAsync(form);
    setEditing(false);
  }

  async function archive() {
    if (!confirm("Archive this item?")) return;
    await deleteItem.mutateAsync();
    navigate("/inventory/items");
  }

  if (isLoading) return <div>Loading...</div>;
  if (error || !item) return <div className="error-box">Item not found or failed to load.</div>;

  return (
    <div>
      <div className="page-header">
        <h1>{item.name}</h1>
        <div className="account-actions">
          {!editing && (
            <>
              <button type="button" className="secondary" onClick={startEdit}>Edit</button>
              <button type="button" className="danger" onClick={archive}>Archive</button>
            </>
          )}
          {editing && (
            <>
              <button type="button" className="primary" onClick={saveEdit} disabled={patchItem.isPending}>
                {patchItem.isPending ? "Saving..." : "Save"}
              </button>
              <button type="button" className="secondary" onClick={() => setEditing(false)}>Cancel</button>
            </>
          )}
          <Link to="/inventory/items" className="small-btn" style={{ textDecoration: "none", padding: "0.2rem 0.5rem" }}>
            Back
          </Link>
        </div>
      </div>

      {patchItem.error && <div className="error-box" style={{ marginBottom: "1rem" }}>Save failed: {String(patchItem.error)}</div>}

      {editing ? (
        <EditForm form={form} onChange={setForm} />
      ) : (
        <ItemKV item={item} />
      )}

      <h2>Transaction History</h2>
      {txData?.data.length === 0 ? (
        <p className="muted">No transactions recorded for this item.</p>
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th>Type</th><th>Qty</th><th>Personnel</th><th>Job Site</th><th>Notes</th><th>When</th>
            </tr>
          </thead>
          <tbody>
            {txData?.data.map((tx) => (
              <tr key={tx.id}>
                <td><span className={`badge ${tx.type === "IN" ? "badge-active" : "badge-running"}`}>{tx.type}</span></td>
                <td>{tx.qty}</td>
                <td>{tx.personnel || <span className="muted">—</span>}</td>
                <td>{tx.jobSite  || <span className="muted">—</span>}</td>
                <td>{tx.notes   || <span className="muted">—</span>}</td>
                <td className="small">{new Date(tx.ts).toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function ItemKV({ item }: { item: ReturnType<typeof useItem>["data"] extends { data: infer T } | undefined ? T : never }) {
  const fields: Array<[string, unknown]> = [
    ["Category",      item.category],
    ["SKU",           item.sku || "—"],
    ["Status",        item.status],
    ["Qty",           `${item.qty} ${item.unit}`],
    ["Min Stock",     item.minStock],
    ["Location",      item.location || "—"],
    ["Model",         item.model || "—"],
    ["Manufacturer",  item.manufacturer || "—"],
    ["Serial Number", item.serialNumber || "—"],
    ["Assigned To",   item.assignedTo || "—"],
    ["Job Site",      item.jobSite || "—"],
    ["Notes",         item.notes || "—"],
  ];
  return (
    <div className="kv-grid">
      {fields.map(([label, val]) => (
        <div key={label} className="kv">
          <span className="kv-label">{label}</span>
          <span className="kv-value">{String(val)}</span>
        </div>
      ))}
    </div>
  );
}

function EditForm({ form, onChange }: { form: PatchItemInput; onChange: (f: PatchItemInput) => void }) {
  function set(key: keyof PatchItemInput, val: string | number) {
    onChange({ ...form, [key]: val });
  }
  return (
    <div className="form">
      <fieldset>
        <legend>Item Details</legend>
        <div className="row-2">
          <div className="field">
            <span className="field-label">Name</span>
            <input value={form.name ?? ""} onChange={(e) => set("name", e.target.value)} />
          </div>
          <div className="field">
            <span className="field-label">SKU</span>
            <input value={form.sku ?? ""} onChange={(e) => set("sku", e.target.value)} />
          </div>
        </div>
        <div className="row-3">
          <div className="field">
            <span className="field-label">Qty</span>
            <input type="number" min="0" value={form.qty ?? 0} onChange={(e) => set("qty", Number(e.target.value))} />
          </div>
          <div className="field">
            <span className="field-label">Unit</span>
            <input value={form.unit ?? ""} onChange={(e) => set("unit", e.target.value)} />
          </div>
          <div className="field">
            <span className="field-label">Min Stock</span>
            <input type="number" min="0" value={form.minStock ?? 0} onChange={(e) => set("minStock", Number(e.target.value))} />
          </div>
        </div>
        <div className="row-2">
          <div className="field">
            <span className="field-label">Location</span>
            <input value={form.location ?? ""} onChange={(e) => set("location", e.target.value)} />
          </div>
          <div className="field">
            <span className="field-label">Job Site</span>
            <input value={form.jobSite ?? ""} onChange={(e) => set("jobSite", e.target.value)} />
          </div>
        </div>
        <div className="row-2">
          <div className="field">
            <span className="field-label">Model</span>
            <input value={form.model ?? ""} onChange={(e) => set("model", e.target.value)} />
          </div>
          <div className="field">
            <span className="field-label">Manufacturer</span>
            <input value={form.manufacturer ?? ""} onChange={(e) => set("manufacturer", e.target.value)} />
          </div>
        </div>
        <div className="row-2">
          <div className="field">
            <span className="field-label">Serial Number</span>
            <input value={form.serialNumber ?? ""} onChange={(e) => set("serialNumber", e.target.value)} />
          </div>
          <div className="field">
            <span className="field-label">Assigned To</span>
            <input value={form.assignedTo ?? ""} onChange={(e) => set("assignedTo", e.target.value)} />
          </div>
        </div>
        <div className="field">
          <span className="field-label">Notes</span>
          <input value={form.notes ?? ""} onChange={(e) => set("notes", e.target.value)} />
        </div>
      </fieldset>
    </div>
  );
}
