import { useState } from "react";
import { Link } from "react-router-dom";

import {
  useProducts,
  useProductCategories,
  useCreateProduct,
} from "../../api/hooks";
import type { BillingPeriod } from "../../api/types";
import { formatCents, parseDollars } from "./formatCents";

export function Products() {
  const [categoryId, setCategoryId] = useState("");
  const [isActive, setIsActive] = useState<string>("");
  const [showForm, setShowForm] = useState(false);

  const { data: productsData, isLoading } = useProducts({
    category_id: categoryId || undefined,
    is_active: isActive === "" ? undefined : isActive === "true",
  });
  const { data: categoriesData } = useProductCategories();
  const createProduct = useCreateProduct();

  const [name, setName] = useState("");
  const [priceDollars, setPriceDollars] = useState("");
  const [period, setPeriod] = useState<BillingPeriod>("monthly");
  const [formCatId, setFormCatId] = useState("");
  const [sku, setSku] = useState("");

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    await createProduct.mutateAsync({
      name,
      price_cents: parseDollars(priceDollars),
      billing_period: period,
      category_id: formCatId || undefined,
      sku: sku || undefined,
    });
    setName("");
    setPriceDollars("");
    setSku("");
    setFormCatId("");
    setShowForm(false);
  }

  const products = productsData?.data ?? [];
  const categories = categoriesData?.data ?? [];

  return (
    <div>
      <div className="page-header" style={{ marginTop: "1rem" }}>
        <span />
        <button
          type="button"
          className="primary"
          onClick={() => setShowForm(!showForm)}
        >
          {showForm ? "Cancel" : "+ New Product"}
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
            placeholder="Price (e.g. 49.99)"
            value={priceDollars}
            onChange={(e) => setPriceDollars(e.target.value)}
            required
          />
          <select value={period} onChange={(e) => setPeriod(e.target.value as BillingPeriod)}>
            <option value="monthly">Monthly</option>
            <option value="annual">Annual</option>
            <option value="one_time">One Time</option>
          </select>
          <select value={formCatId} onChange={(e) => setFormCatId(e.target.value)}>
            <option value="">No category</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
          <input
            placeholder="SKU (optional)"
            value={sku}
            onChange={(e) => setSku(e.target.value)}
          />
          <button type="submit" className="primary" disabled={createProduct.isPending}>
            Save
          </button>
        </form>
      )}

      <div className="filters" style={{ marginTop: "1rem" }}>
        <label>
          <span className="field-label">Category</span>
          <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">All</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </label>
        <label>
          <span className="field-label">Active</span>
          <select value={isActive} onChange={(e) => setIsActive(e.target.value)}>
            <option value="">All</option>
            <option value="true">Active</option>
            <option value="false">Inactive</option>
          </select>
        </label>
      </div>

      {isLoading ? (
        <p className="muted">Loading...</p>
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Category</th>
              <th>Price</th>
              <th>Period</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {products.map((p) => (
              <tr key={p.id}>
                <td>
                  <Link to={`/catalog/products/${p.id}`} className="row-link-anchor">
                    {p.name}
                  </Link>
                </td>
                <td className="muted">{p.category_name ?? "-"}</td>
                <td>{formatCents(p.price_cents)}</td>
                <td className="muted">{p.billing_period}</td>
                <td>
                  <span className={`badge badge-${p.is_active ? "active" : "inactive"}`}>
                    {p.is_active ? "active" : "inactive"}
                  </span>
                </td>
              </tr>
            ))}
            {products.length === 0 && (
              <tr>
                <td colSpan={5} className="muted center">No products found</td>
              </tr>
            )}
          </tbody>
        </table>
      )}
    </div>
  );
}
