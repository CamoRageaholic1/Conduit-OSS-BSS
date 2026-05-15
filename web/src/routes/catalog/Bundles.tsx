import { useState } from "react";
import { Link } from "react-router-dom";

import { useBundles, useCreateBundle } from "../../api/hooks";

export function Bundles() {
  const { data, isLoading } = useBundles();
  const create = useCreateBundle();

  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [discountPct, setDiscountPct] = useState("");

  const bundles = data?.data ?? [];

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    await create.mutateAsync({
      name,
      description: description || undefined,
      discount_pct: discountPct ? parseFloat(discountPct) : undefined,
    });
    setName("");
    setDescription("");
    setDiscountPct("");
    setShowForm(false);
  }

  return (
    <div>
      <div className="page-header" style={{ marginTop: "1rem" }}>
        <span />
        <button
          type="button"
          className="primary"
          onClick={() => setShowForm(!showForm)}
        >
          {showForm ? "Cancel" : "+ New Bundle"}
        </button>
      </div>

      {showForm && (
        <form onSubmit={handleCreate} className="catalog-inline-form">
          <input
            placeholder="Bundle name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
          <input
            placeholder="Description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          <input
            placeholder="Discount % (optional)"
            type="number"
            min="0"
            max="100"
            value={discountPct}
            onChange={(e) => setDiscountPct(e.target.value)}
            style={{ width: 140 }}
          />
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
              <th>Discount</th>
              <th>Products</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {bundles.map((b) => (
              <tr key={b.id}>
                <td>
                  <Link to={`/catalog/bundles/${b.id}`} className="row-link-anchor">
                    {b.name}
                  </Link>
                </td>
                <td className="muted">
                  {b.discount_pct != null ? `${b.discount_pct}%` : "-"}
                </td>
                <td className="muted">{b.product_count ?? 0}</td>
                <td>
                  <span className={`badge badge-${b.is_active ? "active" : "inactive"}`}>
                    {b.is_active ? "active" : "inactive"}
                  </span>
                </td>
              </tr>
            ))}
            {bundles.length === 0 && (
              <tr>
                <td colSpan={4} className="muted center">No bundles yet</td>
              </tr>
            )}
          </tbody>
        </table>
      )}
    </div>
  );
}
