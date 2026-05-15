import { useState } from "react";
import { Link } from "react-router-dom";
import { useInventoryItems } from "../../api/inventory";
import type { ItemCategory, InventoryItem, ItemStatus } from "../../api/types-inventory";

const CATEGORIES: ItemCategory[] = [
  "Construction Equipment",
  "Fiber Reels",
  "CPE",
  "Network Equipment",
  "Consumables",
];

const STATUS_OPTIONS: ItemStatus[] = ["In Stock", "Low Stock", "Out of Stock"];

export function InventoryList() {
  const [search, setSearch]     = useState("");
  const [status, setStatus]     = useState("");
  const [category, setCategory] = useState<ItemCategory | "">("");

  const { data, isLoading, error } = useInventoryItems({
    search: search || undefined,
    status: status || undefined,
  });

  const grouped = data?.data ?? {};

  const categoriesToShow = category
    ? [category as ItemCategory]
    : CATEGORIES.filter((c) => (grouped[c]?.length ?? 0) > 0);

  return (
    <div>
      <div className="page-header">
        <h1>Inventory Items</h1>
        <Link to="/inventory/dashboard" className="primary-link">Dashboard</Link>
      </div>

      <div className="filters">
        <label>
          <span className="field-label">Search</span>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Name, SKU, serial..."
          />
        </label>
        <label>
          <span className="field-label">Category</span>
          <select value={category} onChange={(e) => setCategory(e.target.value as ItemCategory | "")}>
            <option value="">All categories</option>
            {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
        <label>
          <span className="field-label">Status</span>
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All</option>
            {STATUS_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
      </div>

      {isLoading ? (
        <div>Loading...</div>
      ) : error ? (
        <ErrorBox error={error} />
      ) : (
        categoriesToShow.length === 0 ? (
          <p className="muted">No items match these filters.</p>
        ) : (
          categoriesToShow.map((cat) => (
            <div key={cat}>
              <h2>{cat}</h2>
              <ItemsTable rows={grouped[cat] ?? []} category={cat} />
            </div>
          ))
        )
      )}
    </div>
  );
}

function ItemsTable({ rows, category }: { rows: InventoryItem[]; category: string }) {
  if (rows.length === 0) return <p className="muted">No items in this category.</p>;
  return (
    <table className="data-table">
      <thead>
        <tr>
          <th>Name</th>
          <th>SKU</th>
          <th>Qty</th>
          <th>Min Stock</th>
          <th>Status</th>
          <th>Location</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((item) => (
          <tr key={item.id} className="row-link">
            <td>
              <Link
                to={`/inventory/items/${encodeURIComponent(category)}/${item.id}`}
                className="row-link-anchor"
              >
                {item.name}
              </Link>
            </td>
            <td className="mono small">{item.sku || <span className="muted">—</span>}</td>
            <td>
              {item.qty} {item.unit}
            </td>
            <td className="small">{item.minStock}</td>
            <td>
              <StatusBadge status={item.status} />
            </td>
            <td className="small">{item.location || <span className="muted">—</span>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function StatusBadge({ status }: { status: string }) {
  const cls =
    status === "In Stock"     ? "badge-active"    :
    status === "Low Stock"    ? "badge-running"   :
    status === "Out of Stock" ? "badge-cancelled" :
    "badge-closed";
  return <span className={`badge ${cls}`}>{status}</span>;
}

function ErrorBox({ error }: { error: unknown }) {
  const msg = error instanceof Error ? error.message : String(error);
  return <div className="error-box">Failed to load: {msg}</div>;
}
