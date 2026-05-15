import { useState } from "react";
import { Link } from "react-router-dom";

import { useDiscounts, useCreateDiscount } from "../../api/hooks";
import type { DiscountKind } from "../../api/types";

export function Discounts() {
  const { data, isLoading } = useDiscounts();
  const create = useCreateDiscount();

  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<DiscountKind>("percentage");
  const [value, setValue] = useState("");
  const [maxMonths, setMaxMonths] = useState("");
  const [description, setDescription] = useState("");

  const discounts = data?.data ?? [];

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    await create.mutateAsync({
      name,
      description: description || undefined,
      discount_type: kind,
      value: parseFloat(value),
      max_months: maxMonths ? parseInt(maxMonths) : undefined,
    });
    setName("");
    setValue("");
    setMaxMonths("");
    setDescription("");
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
          {showForm ? "Cancel" : "+ New Discount"}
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
          <select value={kind} onChange={(e) => setKind(e.target.value as DiscountKind)}>
            <option value="percentage">Percentage</option>
            <option value="fixed_cents">Fixed cents</option>
          </select>
          <input
            placeholder={kind === "percentage" ? "Value (e.g. 15)" : "Cents (e.g. 500)"}
            type="number"
            min="0"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            required
            style={{ width: 160 }}
          />
          <input
            placeholder="Max months (optional)"
            type="number"
            min="1"
            value={maxMonths}
            onChange={(e) => setMaxMonths(e.target.value)}
            style={{ width: 140 }}
          />
          <input
            placeholder="Description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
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
              <th>Type</th>
              <th>Value</th>
              <th>Max months</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {discounts.map((d) => (
              <tr key={d.id}>
                <td>
                  <Link to={`/catalog/discounts/${d.id}`} className="row-link-anchor">
                    {d.name}
                  </Link>
                </td>
                <td className="muted">{d.discount_type}</td>
                <td>
                  {d.discount_type === "percentage"
                    ? `${d.value}%`
                    : `$${(Number(d.value) / 100).toFixed(2)}`}
                </td>
                <td className="muted">{d.max_months ?? "-"}</td>
                <td>
                  <span className={`badge badge-${d.is_active ? "active" : "inactive"}`}>
                    {d.is_active ? "active" : "inactive"}
                  </span>
                </td>
              </tr>
            ))}
            {discounts.length === 0 && (
              <tr>
                <td colSpan={5} className="muted center">No discounts yet</td>
              </tr>
            )}
          </tbody>
        </table>
      )}
    </div>
  );
}
