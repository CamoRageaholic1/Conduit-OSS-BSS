import { useState } from "react";
import { useParams, useNavigate } from "react-router-dom";

import { useProduct, usePatchProduct, useDeleteProduct, useProductCategories } from "../../api/hooks";
import type { BillingPeriod } from "../../api/types";
import { formatCents, parseDollars } from "./formatCents";

export function ProductDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const { data, isLoading } = useProduct(id);
  const { data: categoriesData } = useProductCategories();
  const patch = usePatchProduct();
  const del = useDeleteProduct();

  const product = data?.data;
  const categories = categoriesData?.data ?? [];

  const [name, setName] = useState<string | undefined>();
  const [description, setDescription] = useState<string | undefined>();
  const [priceDollars, setPriceDollars] = useState<string | undefined>();
  const [period, setPeriod] = useState<BillingPeriod | undefined>();
  const [categoryId, setCategoryId] = useState<string | undefined>();
  const [sku, setSku] = useState<string | undefined>();
  const [isActive, setIsActive] = useState<boolean | undefined>();
  const [confirmDelete, setConfirmDelete] = useState(false);

  if (isLoading) return <p className="muted">Loading...</p>;
  if (!product) return <p className="muted">Product not found</p>;

  const displayName = name ?? product.name;
  const displayDesc = description ?? product.description ?? "";
  const displayPrice = priceDollars ?? (product.price_cents / 100).toFixed(2);
  const displayPeriod = period ?? product.billing_period;
  const displayCatId = categoryId ?? product.category_id ?? "";
  const displaySku = sku ?? product.sku ?? "";
  const displayActive = isActive ?? product.is_active;

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    await patch.mutateAsync({
      id: product!.id,
      patch: {
        name: displayName,
        description: displayDesc || undefined,
        price_cents: parseDollars(displayPrice),
        billing_period: displayPeriod,
        category_id: displayCatId || undefined,
        sku: displaySku || undefined,
        is_active: displayActive,
      },
    });
  }

  async function handleDelete() {
    await del.mutateAsync({ id: product!.id });
    navigate("/catalog/products");
  }

  return (
    <div className="form" style={{ marginTop: "1rem" }}>
      <div className="page-header">
        <h2 style={{ margin: 0 }}>{product.name}</h2>
        <span className={`badge badge-${product.is_active ? "active" : "inactive"}`}>
          {product.is_active ? "active" : "inactive"}
        </span>
      </div>

      <form onSubmit={handleSave}>
        <fieldset>
          <legend>Details</legend>
          <div className="field">
            <label className="field-label">Name</label>
            <input value={displayName} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="field">
            <label className="field-label">Description</label>
            <input value={displayDesc} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <div className="row-2">
            <div className="field">
              <label className="field-label">Price (dollars)</label>
              <input
                value={displayPrice}
                onChange={(e) => setPriceDollars(e.target.value)}
                placeholder="49.99"
              />
            </div>
            <div className="field">
              <label className="field-label">Billing Period</label>
              <select value={displayPeriod} onChange={(e) => setPeriod(e.target.value as BillingPeriod)}>
                <option value="monthly">Monthly</option>
                <option value="annual">Annual</option>
                <option value="one_time">One Time</option>
              </select>
            </div>
          </div>
          <div className="row-2">
            <div className="field">
              <label className="field-label">Category</label>
              <select value={displayCatId} onChange={(e) => setCategoryId(e.target.value)}>
                <option value="">None</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="field-label">SKU</label>
              <input value={displaySku} onChange={(e) => setSku(e.target.value)} />
            </div>
          </div>
          <div className="field-inline">
            <input
              type="checkbox"
              id="is_active"
              checked={displayActive}
              onChange={(e) => setIsActive(e.target.checked)}
            />
            <label htmlFor="is_active" className="field-label">Active</label>
          </div>
        </fieldset>
        <div style={{ display: "flex", gap: "0.75rem", alignItems: "center" }}>
          <button type="submit" className="primary" disabled={patch.isPending}>
            Save changes
          </button>
          <span className="muted small">
            {formatCents(product.price_cents)} / {product.billing_period}
          </span>
        </div>
      </form>

      <div style={{ marginTop: "2rem", paddingTop: "1rem", borderTop: "1px solid var(--border)" }}>
        {confirmDelete ? (
          <div style={{ display: "flex", gap: "0.75rem", alignItems: "center" }}>
            <span className="muted small">Soft-delete this product?</span>
            <button type="button" className="danger" onClick={handleDelete} disabled={del.isPending}>
              Confirm deactivate
            </button>
            <button type="button" className="secondary" onClick={() => setConfirmDelete(false)}>
              Cancel
            </button>
          </div>
        ) : (
          <button type="button" className="danger" onClick={() => setConfirmDelete(true)}>
            Deactivate product
          </button>
        )}
      </div>
    </div>
  );
}
