import { useState } from "react";

import {
  useProductCategories,
  useCreateProductCategory,
  usePatchProductCategory,
  useDeleteProductCategory,
} from "../../api/hooks";

export function Categories() {
  const { data, isLoading } = useProductCategories();
  const create = useCreateProductCategory();
  const patch = usePatchProductCategory();
  const del = useDeleteProductCategory();

  const [newName, setNewName] = useState("");
  const [newSort, setNewSort] = useState("0");
  const [editId, setEditId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editSort, setEditSort] = useState("0");
  const [error, setError] = useState<string | null>(null);

  const categories = data?.data ?? [];

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await create.mutateAsync({ name: newName, sort_order: parseInt(newSort) || 0 });
      setNewName("");
      setNewSort("0");
    } catch (err: any) {
      setError(err?.message ?? "Failed to create category");
    }
  }

  function startEdit(id: string, name: string, sort: number) {
    setEditId(id);
    setEditName(name);
    setEditSort(String(sort));
  }

  async function handlePatch(e: React.FormEvent) {
    e.preventDefault();
    if (!editId) return;
    await patch.mutateAsync({
      id: editId,
      patch: { name: editName, sort_order: parseInt(editSort) || 0 },
    });
    setEditId(null);
  }

  async function handleDelete(id: string) {
    setError(null);
    try {
      await del.mutateAsync(id);
    } catch (err: any) {
      setError(err?.body?.message ?? err?.message ?? "Cannot delete");
    }
  }

  return (
    <div style={{ marginTop: "1rem" }}>
      {error && <p style={{ color: "var(--bad)" }}>{error}</p>}

      <form onSubmit={handleCreate} className="catalog-inline-form">
        <input
          placeholder="Category name"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          required
        />
        <input
          placeholder="Sort order"
          type="number"
          value={newSort}
          onChange={(e) => setNewSort(e.target.value)}
          style={{ width: 80 }}
        />
        <button type="submit" className="primary" disabled={create.isPending}>
          Add category
        </button>
      </form>

      {isLoading ? (
        <p className="muted">Loading...</p>
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Sort</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {categories.map((c) => (
              <tr key={c.id}>
                <td>
                  {editId === c.id ? (
                    <form onSubmit={handlePatch} style={{ display: "flex", gap: "0.5rem" }}>
                      <input
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        required
                        style={{ maxWidth: 200 }}
                      />
                      <input
                        type="number"
                        value={editSort}
                        onChange={(e) => setEditSort(e.target.value)}
                        style={{ width: 70 }}
                      />
                      <button type="submit" className="primary" disabled={patch.isPending}>
                        Save
                      </button>
                      <button type="button" className="secondary" onClick={() => setEditId(null)}>
                        Cancel
                      </button>
                    </form>
                  ) : (
                    c.name
                  )}
                </td>
                <td className="muted">{c.sort_order}</td>
                <td>
                  {editId !== c.id && (
                    <div className="actions-cell">
                      <button
                        type="button"
                        className="small-btn"
                        onClick={() => startEdit(c.id, c.name, c.sort_order)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="small-btn"
                        style={{ color: "var(--bad)" }}
                        onClick={() => handleDelete(c.id)}
                      >
                        Delete
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
            {categories.length === 0 && (
              <tr>
                <td colSpan={3} className="muted center">No categories yet</td>
              </tr>
            )}
          </tbody>
        </table>
      )}
    </div>
  );
}
