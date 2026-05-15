import { useState } from "react";
import { useParams, useNavigate } from "react-router-dom";

import { useDiscount, usePatchDiscount, useDeleteDiscount } from "../../api/hooks";
import type { DiscountKind } from "../../api/types";

export function DiscountDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const { data, isLoading } = useDiscount(id);
  const patch = usePatchDiscount();
  const del = useDeleteDiscount();

  const discount = data?.data;

  const [name, setName] = useState<string | undefined>();
  const [description, setDescription] = useState<string | undefined>();
  const [kind, setKind] = useState<DiscountKind | undefined>();
  const [value, setValue] = useState<string | undefined>();
  const [maxMonths, setMaxMonths] = useState<string | undefined>();
  const [isActive, setIsActive] = useState<boolean | undefined>();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (isLoading) return <p className="muted">Loading...</p>;
  if (!discount) return <p className="muted">Discount not found</p>;

  const displayName = name ?? discount.name;
  const displayDesc = description ?? discount.description ?? "";
  const displayKind = kind ?? discount.discount_type;
  const displayValue = value ?? String(discount.value);
  const displayMaxMonths = maxMonths ?? (discount.max_months != null ? String(discount.max_months) : "");
  const displayActive = isActive ?? discount.is_active;

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await patch.mutateAsync({
        id: discount!.id,
        patch: {
          name: displayName,
          description: displayDesc || undefined,
          discount_type: displayKind,
          value: parseFloat(displayValue),
          max_months: displayMaxMonths ? parseInt(displayMaxMonths) : undefined,
          is_active: displayActive,
        },
      });
    } catch (err: any) {
      setError(err?.body?.message ?? "Save failed");
    }
  }

  async function handleDelete() {
    setError(null);
    try {
      await del.mutateAsync(discount!.id);
      navigate("/catalog/discounts");
    } catch (err: any) {
      setError(err?.body?.message ?? "Delete failed");
    }
  }

  return (
    <div className="form" style={{ marginTop: "1rem" }}>
      <div className="page-header">
        <h2 style={{ margin: 0 }}>{discount.name}</h2>
        <span className={`badge badge-${discount.is_active ? "active" : "inactive"}`}>
          {discount.is_active ? "active" : "inactive"}
        </span>
      </div>

      {error && <p style={{ color: "var(--bad)" }}>{error}</p>}

      <form onSubmit={handleSave}>
        <fieldset>
          <legend>Details</legend>
          <div className="field">
            <label className="field-label">Name</label>
            <input
              value={displayName}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>
          <div className="field">
            <label className="field-label">Description</label>
            <input
              value={displayDesc}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          <div className="row-2">
            <div className="field">
              <label className="field-label">Type</label>
              <select
                value={displayKind}
                onChange={(e) => setKind(e.target.value as DiscountKind)}
              >
                <option value="percentage">Percentage</option>
                <option value="fixed_cents">Fixed cents</option>
              </select>
            </div>
            <div className="field">
              <label className="field-label">
                Value {displayKind === "percentage" ? "(%)" : "(cents)"}
              </label>
              <input
                type="number"
                min="0"
                value={displayValue}
                onChange={(e) => setValue(e.target.value)}
                required
              />
            </div>
          </div>
          <div className="row-2">
            <div className="field">
              <label className="field-label">Max months</label>
              <input
                type="number"
                min="1"
                value={displayMaxMonths}
                onChange={(e) => setMaxMonths(e.target.value)}
                placeholder="No limit"
              />
            </div>
            <div className="field-inline" style={{ alignSelf: "flex-end", paddingBottom: "0.25rem" }}>
              <input
                type="checkbox"
                id="disc_active"
                checked={displayActive}
                onChange={(e) => setIsActive(e.target.checked)}
              />
              <label htmlFor="disc_active" className="field-label">Active</label>
            </div>
          </div>
        </fieldset>
        <button type="submit" className="primary" disabled={patch.isPending}>
          Save changes
        </button>
      </form>

      <div style={{ marginTop: "2rem", paddingTop: "1rem", borderTop: "1px solid var(--border)" }}>
        {confirmDelete ? (
          <div style={{ display: "flex", gap: "0.75rem", alignItems: "center" }}>
            <span className="muted small">Delete this discount?</span>
            <button type="button" className="danger" onClick={handleDelete} disabled={del.isPending}>
              Confirm delete
            </button>
            <button type="button" className="secondary" onClick={() => setConfirmDelete(false)}>
              Cancel
            </button>
          </div>
        ) : (
          <button type="button" className="danger" onClick={() => setConfirmDelete(true)}>
            Delete discount
          </button>
        )}
      </div>
    </div>
  );
}
