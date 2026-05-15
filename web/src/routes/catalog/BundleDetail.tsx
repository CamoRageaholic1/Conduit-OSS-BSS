import { useState } from "react";
import { useParams, useNavigate } from "react-router-dom";

import {
  useBundle,
  usePatchBundle,
  useDeleteBundle,
  useAddBundleProduct,
  useRemoveBundleProduct,
  useProducts,
} from "../../api/hooks";
import { formatCents } from "./formatCents";

export function BundleDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const { data, isLoading } = useBundle(id);
  const { data: productsData } = useProducts();
  const patch = usePatchBundle();
  const del = useDeleteBundle();
  const addProduct = useAddBundleProduct();
  const removeProduct = useRemoveBundleProduct();

  const bundle = data?.data;
  const allProducts = productsData?.data ?? [];

  const [name, setName] = useState<string | undefined>();
  const [description, setDescription] = useState<string | undefined>();
  const [discountPct, setDiscountPct] = useState<string | undefined>();
  const [isActive, setIsActive] = useState<boolean | undefined>();
  const [selectedProductId, setSelectedProductId] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (isLoading) return <p className="muted">Loading...</p>;
  if (!bundle) return <p className="muted">Bundle not found</p>;

  const bundleProductIds = new Set((bundle.products ?? []).map((p) => p.product_id));
  const availableProducts = allProducts.filter((p) => !bundleProductIds.has(p.id));

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    await patch.mutateAsync({
      id: bundle!.id,
      patch: {
        name: name ?? bundle!.name,
        description: description ?? bundle!.description ?? undefined,
        discount_pct: discountPct !== undefined
          ? (discountPct ? parseFloat(discountPct) : undefined)
          : bundle!.discount_pct ?? undefined,
        is_active: isActive ?? bundle!.is_active,
      },
    });
  }

  async function handleAddProduct() {
    if (!selectedProductId) return;
    setError(null);
    try {
      await addProduct.mutateAsync({ bundleId: bundle!.id, productId: selectedProductId });
      setSelectedProductId("");
    } catch (err: any) {
      setError(err?.body?.message ?? "Failed to add product");
    }
  }

  async function handleRemoveProduct(productId: string) {
    await removeProduct.mutateAsync({ bundleId: bundle!.id, productId });
  }

  async function handleDelete() {
    await del.mutateAsync(bundle!.id);
    navigate("/catalog/bundles");
  }

  return (
    <div className="form" style={{ marginTop: "1rem" }}>
      <div className="page-header">
        <h2 style={{ margin: 0 }}>{bundle.name}</h2>
        <span className={`badge badge-${bundle.is_active ? "active" : "inactive"}`}>
          {bundle.is_active ? "active" : "inactive"}
        </span>
      </div>

      <form onSubmit={handleSave}>
        <fieldset>
          <legend>Details</legend>
          <div className="field">
            <label className="field-label">Name</label>
            <input
              value={name ?? bundle.name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>
          <div className="field">
            <label className="field-label">Description</label>
            <input
              value={description ?? bundle.description ?? ""}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          <div className="row-2">
            <div className="field">
              <label className="field-label">Discount %</label>
              <input
                type="number"
                min="0"
                max="100"
                value={discountPct ?? (bundle.discount_pct != null ? String(bundle.discount_pct) : "")}
                onChange={(e) => setDiscountPct(e.target.value)}
                placeholder="0"
              />
            </div>
            <div className="field-inline" style={{ alignSelf: "flex-end", paddingBottom: "0.25rem" }}>
              <input
                type="checkbox"
                id="bundle_active"
                checked={isActive ?? bundle.is_active}
                onChange={(e) => setIsActive(e.target.checked)}
              />
              <label htmlFor="bundle_active" className="field-label">Active</label>
            </div>
          </div>
        </fieldset>
        <button type="submit" className="primary" disabled={patch.isPending}>
          Save changes
        </button>
      </form>

      <h2>Products in this bundle</h2>
      {error && <p style={{ color: "var(--bad)" }}>{error}</p>}

      <div className="catalog-inline-form" style={{ marginBottom: "0.75rem" }}>
        <select
          value={selectedProductId}
          onChange={(e) => setSelectedProductId(e.target.value)}
        >
          <option value="">Select product to add...</option>
          {availableProducts.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} ({formatCents(p.price_cents)})
            </option>
          ))}
        </select>
        <button
          type="button"
          className="primary"
          onClick={handleAddProduct}
          disabled={!selectedProductId || addProduct.isPending}
        >
          Add
        </button>
      </div>

      <table className="data-table">
        <thead>
          <tr>
            <th>Product</th>
            <th>Price</th>
            <th>Period</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {(bundle.products ?? []).map((bp) => (
            <tr key={bp.product_id}>
              <td>{bp.product_name}</td>
              <td>{formatCents(bp.price_cents)}</td>
              <td className="muted">{bp.billing_period}</td>
              <td>
                <button
                  type="button"
                  className="small-btn"
                  style={{ color: "var(--bad)" }}
                  onClick={() => handleRemoveProduct(bp.product_id)}
                  disabled={removeProduct.isPending}
                >
                  Remove
                </button>
              </td>
            </tr>
          ))}
          {(bundle.products ?? []).length === 0 && (
            <tr>
              <td colSpan={4} className="muted center">No products in bundle</td>
            </tr>
          )}
        </tbody>
      </table>

      <div style={{ marginTop: "2rem", paddingTop: "1rem", borderTop: "1px solid var(--border)" }}>
        {confirmDelete ? (
          <div style={{ display: "flex", gap: "0.75rem", alignItems: "center" }}>
            <span className="muted small">Delete this bundle?</span>
            <button type="button" className="danger" onClick={handleDelete} disabled={del.isPending}>
              Confirm delete
            </button>
            <button type="button" className="secondary" onClick={() => setConfirmDelete(false)}>
              Cancel
            </button>
          </div>
        ) : (
          <button type="button" className="danger" onClick={() => setConfirmDelete(true)}>
            Delete bundle
          </button>
        )}
      </div>
    </div>
  );
}
