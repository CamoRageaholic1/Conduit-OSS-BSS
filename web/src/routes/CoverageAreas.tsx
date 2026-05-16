import { Link } from "react-router-dom";

import { useCoverageAreas, useDeleteCoverageArea } from "../api/hooks";
import type { CoverageArea } from "../api/types";

function formatArea(sqm: number | null): string {
  if (sqm === null) return "N/A";
  const km2 = sqm / 1_000_000;
  return `${km2.toFixed(2)} km²`;
}

export function CoverageAreas() {
  const { data, isLoading, error } = useCoverageAreas();
  const deleteMutation = useDeleteCoverageArea();

  if (isLoading) return <div className="page-loading">Loading...</div>;
  if (error) return <div className="page-error">Failed to load coverage areas.</div>;

  const areas: CoverageArea[] = data?.data ?? [];

  function handleSoftDelete(id: string) {
    if (!confirm("Deactivate this coverage area?")) return;
    deleteMutation.mutate({ id });
  }

  return (
    <div>
      <div className="page-header">
        <h1>Coverage Areas</h1>
        <Link to="/coverage-areas/new" className="primary-link">+ New Area</Link>
      </div>

      {areas.length === 0 ? (
        <p className="empty-state">No coverage areas defined yet.</p>
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Slug</th>
              <th>Area</th>
              <th>Products</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {areas.map((area) => (
              <tr key={area.id}>
                <td>
                  <Link to={`/coverage-areas/${area.id}`}>{area.name}</Link>
                </td>
                <td>{area.slug}</td>
                <td>{formatArea(area.area_sqm)}</td>
                <td>{area.product_count}</td>
                <td>
                  <span className={`badge badge-${area.is_active ? "active" : "cancelled"}`}>
                    {area.is_active ? "active" : "inactive"}
                  </span>
                </td>
                <td>
                  {area.is_active && (
                    <button
                      type="button"
                      className="small-btn"
                      onClick={() => handleSoftDelete(area.id)}
                    >
                      Deactivate
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
