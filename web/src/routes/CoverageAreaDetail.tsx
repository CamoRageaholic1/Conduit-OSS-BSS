import { useState } from "react";
import { useParams } from "react-router-dom";

import {
  useCoverageArea,
  usePatchCoverageArea,
  useLinkProductToArea,
  useUnlinkProductFromArea,
} from "../api/hooks";
import type { CoverageAreaProduct } from "../api/types";

function formatArea(sqm: number | null): string {
  if (sqm === null) return "N/A";
  return `${(sqm / 1_000_000).toFixed(2)} km²`;
}

export function CoverageAreaDetail() {
  const { id } = useParams<{ id: string }>();
  const { data, isLoading, error } = useCoverageArea(id);
  const patchMutation = usePatchCoverageArea();
  const linkMutation = useLinkProductToArea();
  const unlinkMutation = useUnlinkProductFromArea();

  const [editName, setEditName] = useState<string | null>(null);
  const [editSlug, setEditSlug] = useState<string | null>(null);
  const [editNotes, setEditNotes] = useState<string | null>(null);
  const [linkProductId, setLinkProductId] = useState("");
  const [linkPrice, setLinkPrice] = useState("");
  const [saveMsg, setSaveMsg] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);

  if (isLoading) return <div className="page-loading">Loading...</div>;
  if (error || !data) return <div className="page-error">Coverage area not found.</div>;

  const area = data.data;
  const name = editName ?? area.name;
  const slug = editSlug ?? area.slug;
  const notes = editNotes ?? (area.notes ?? "");

  async function handleSave() {
    if (!id) return;
    setSaveMsg(null);
    try {
      await patchMutation.mutateAsync({
        id,
        name: name !== area.name ? name : undefined,
        slug: slug !== area.slug ? slug : undefined,
        notes: notes !== (area.notes ?? "") ? notes || null : undefined,
      });
      setEditName(null);
      setEditSlug(null);
      setEditNotes(null);
      setSaveMsg("Saved.");
    } catch {
      setSaveMsg("Save failed.");
    }
  }

  async function handleToggleActive() {
    if (!id) return;
    await patchMutation.mutateAsync({ id, is_active: !area.is_active });
  }

  async function handleLinkProduct(e: React.FormEvent) {
    e.preventDefault();
    setLinkError(null);
    if (!id || !linkProductId.trim()) return;
    const price = linkPrice ? parseInt(linkPrice, 10) : undefined;
    try {
      await linkMutation.mutateAsync({
        areaId: id,
        product_id: linkProductId.trim(),
        override_price_cents: price,
      });
      setLinkProductId("");
      setLinkPrice("");
    } catch (err: any) {
      setLinkError(err.message ?? "Failed to link product.");
    }
  }

  async function handleUnlink(productId: string) {
    if (!id) return;
    await unlinkMutation.mutateAsync({ areaId: id, productId });
  }

  return (
    <div style={{ maxWidth: 720 }}>
      <div className="page-header">
        <h1>{area.name}</h1>
        <button type="button" className="small-btn" onClick={handleToggleActive}>
          {area.is_active ? "Deactivate" : "Reactivate"}
        </button>
      </div>

      <section style={{ marginBottom: 24 }}>
        <h2 style={{ fontSize: "1rem", marginBottom: 12 }}>Details</h2>
        <label>
          <span className="field-label">Name</span>
          <input
            type="text"
            value={name}
            onChange={(e) => setEditName(e.target.value)}
            maxLength={200}
          />
        </label>
        <label>
          <span className="field-label">Slug</span>
          <input
            type="text"
            value={slug}
            onChange={(e) => setEditSlug(e.target.value)}
            pattern="^[a-z0-9-]+$"
            maxLength={100}
          />
        </label>
        <label>
          <span className="field-label">Notes</span>
          <textarea
            value={notes}
            onChange={(e) => setEditNotes(e.target.value)}
            rows={3}
            maxLength={2000}
          />
        </label>
        <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
          <button type="button" className="primary-btn" onClick={handleSave} disabled={patchMutation.isPending}>
            {patchMutation.isPending ? "Saving..." : "Save Changes"}
          </button>
          {saveMsg && <span style={{ fontSize: "0.85rem" }}>{saveMsg}</span>}
        </div>
      </section>

      <section style={{ marginBottom: 24 }}>
        <h2 style={{ fontSize: "1rem", marginBottom: 8 }}>Info</h2>
        <dl style={{ display: "grid", gridTemplateColumns: "max-content 1fr", gap: "4px 16px" }}>
          <dt>Status</dt>
          <dd>
            <span className={`badge badge-${area.is_active ? "active" : "cancelled"}`}>
              {area.is_active ? "active" : "inactive"}
            </span>
          </dd>
          <dt>Area</dt>
          <dd>{formatArea(area.area_sqm)}</dd>
          <dt>Created</dt>
          <dd>{new Date(area.created_at).toLocaleDateString()}</dd>
        </dl>
      </section>

      <section>
        <h2 style={{ fontSize: "1rem", marginBottom: 12 }}>Products in this area</h2>

        {area.products.length === 0 ? (
          <p style={{ color: "#666", marginBottom: 12 }}>No products linked yet.</p>
        ) : (
          <table className="data-table" style={{ marginBottom: 16 }}>
            <thead>
              <tr>
                <th>Product</th>
                <th>Base price</th>
                <th>Override price</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {area.products.map((p: CoverageAreaProduct) => (
                <tr key={p.id}>
                  <td>{p.name}</td>
                  <td>${(p.price_cents / 100).toFixed(2)}</td>
                  <td>
                    {p.override_price_cents !== null
                      ? `$${(p.override_price_cents / 100).toFixed(2)}`
                      : "-"}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="small-btn"
                      onClick={() => handleUnlink(p.id)}
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <form onSubmit={handleLinkProduct} style={{ display: "flex", gap: 8, alignItems: "flex-end" }}>
          <label style={{ flex: 2 }}>
            <span className="field-label">Product ID</span>
            <input
              type="text"
              value={linkProductId}
              onChange={(e) => setLinkProductId(e.target.value)}
              placeholder="UUID"
            />
          </label>
          <label style={{ flex: 1 }}>
            <span className="field-label">Override price (cents)</span>
            <input
              type="number"
              value={linkPrice}
              onChange={(e) => setLinkPrice(e.target.value)}
              placeholder="optional"
              min={0}
            />
          </label>
          <button type="submit" className="primary-btn" disabled={linkMutation.isPending}>
            Link
          </button>
        </form>
        {linkError && <p style={{ color: "red", marginTop: 4 }}>{linkError}</p>}
      </section>
    </div>
  );
}
