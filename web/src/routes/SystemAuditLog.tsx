import { useState } from "react";
import { Link } from "react-router-dom";

import {
  useAuditLog,
  useAuditActions,
  useAuditEntityTypes,
  useAuditActors,
} from "../api/hooks";
import type { AuditFilters, AuditRow } from "../api/types";

const ENTITY_LINKS: Record<string, (id: string) => string> = {
  ticket: (id) => `/tickets/${id}`,
  dispatch_assignment: (id) => `/dispatch/${id}`,
  technician: (id) => `/technicians/${id}`,
};

function shortId(id: string | null): string {
  if (!id) return "-";
  return id.slice(0, 8) + "...";
}

function exportCsv(rows: AuditRow[]): void {
  const headers = ["id", "created_at", "actor", "action", "entity_type", "entity_id", "account_id", "details"];
  const lines = rows.map((r) =>
    [
      r.id,
      r.created_at,
      r.actor ?? "",
      r.action,
      r.entity_type,
      r.entity_id ?? "",
      r.account_id ?? "",
      JSON.stringify(r.details),
    ]
      .map((v) => `"${String(v).replace(/"/g, '""')}"`)
      .join(",")
  );
  const csv = [headers.join(","), ...lines].join("\n");
  const blob = new Blob([csv], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `audit-log-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

const PAGE_SIZES = [25, 50, 100, 200] as const;

const EMPTY_FILTERS: AuditFilters = {
  account_id: undefined,
  actor: undefined,
  action: undefined,
  entity_type: undefined,
  entity_id: undefined,
  from: undefined,
  to: undefined,
  q: undefined,
  limit: 50,
  offset: 0,
};

function DetailsCell({ details }: { details: Record<string, unknown> }) {
  const [expanded, setExpanded] = useState(false);
  const preview = JSON.stringify(details);
  if (!preview || preview === "{}") return <span className="muted">-</span>;
  return expanded ? (
    <div>
      <pre className="audit-details-expanded">{JSON.stringify(details, null, 2)}</pre>
      <button type="button" className="small-btn" onClick={() => setExpanded(false)}>Collapse</button>
    </div>
  ) : (
    <span
      className="audit-details-preview"
      onClick={() => setExpanded(true)}
      style={{ cursor: "pointer" }}
      title="Click to expand"
    >
      {preview.slice(0, 60)}{preview.length > 60 ? "..." : ""}
    </span>
  );
}

export function SystemAuditLog() {
  const [filters, setFilters] = useState<AuditFilters>({ ...EMPTY_FILTERS });

  const { data, isLoading, error } = useAuditLog(filters);
  const { data: actionsData } = useAuditActions();
  const { data: entityTypesData } = useAuditEntityTypes();
  const { data: actorsData } = useAuditActors();

  const rows = data?.data ?? [];
  const count = data?.count ?? 0;
  const limit = filters.limit ?? 50;
  const offset = filters.offset ?? 0;

  function set(partial: Partial<AuditFilters>) {
    setFilters((prev) => ({ ...prev, ...partial, offset: 0 }));
  }

  function clearFilters() {
    setFilters({ ...EMPTY_FILTERS });
  }

  const hasFilters = Object.entries(filters).some(([k, v]) => {
    if (k === "limit" || k === "offset") return false;
    return v !== undefined && v !== "";
  });

  return (
    <div>
      <div className="page-header">
        <h1>Audit Log</h1>
        <button
          type="button"
          className="secondary"
          onClick={() => exportCsv(rows)}
          disabled={rows.length === 0}
        >
          Export CSV
        </button>
      </div>

      <div className="audit-filter-row">
        <label>
          Actor
          <select
            className="filters-input"
            value={filters.actor ?? ""}
            onChange={(e) => set({ actor: e.target.value || undefined })}
          >
            <option value="">All actors</option>
            {actorsData?.data.map((a) => (
              <option key={a} value={a}>{a}</option>
            ))}
          </select>
        </label>

        <label>
          Action
          <select
            className="filters-input"
            value={filters.action ?? ""}
            onChange={(e) => set({ action: e.target.value || undefined })}
          >
            <option value="">All actions</option>
            {actionsData?.data.map((a) => (
              <option key={a} value={a}>{a}</option>
            ))}
          </select>
        </label>

        <label>
          Entity type
          <select
            className="filters-input"
            value={filters.entity_type ?? ""}
            onChange={(e) => set({ entity_type: e.target.value || undefined })}
          >
            <option value="">All types</option>
            {entityTypesData?.data.map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>
        </label>

        <label>
          Account ID
          <input
            type="text"
            className="filters-input"
            placeholder="UUID or 'null'"
            value={filters.account_id ?? ""}
            onChange={(e) => set({ account_id: e.target.value || undefined })}
          />
        </label>

        <label>
          Entity ID
          <input
            type="text"
            className="filters-input"
            placeholder="UUID"
            value={filters.entity_id ?? ""}
            onChange={(e) => set({ entity_id: e.target.value || undefined })}
          />
        </label>

        <label>
          From
          <input
            type="datetime-local"
            className="filters-input"
            value={filters.from ? filters.from.slice(0, 16) : ""}
            onChange={(e) => set({ from: e.target.value ? new Date(e.target.value).toISOString() : undefined })}
          />
        </label>

        <label>
          To
          <input
            type="datetime-local"
            className="filters-input"
            value={filters.to ? filters.to.slice(0, 16) : ""}
            onChange={(e) => set({ to: e.target.value ? new Date(e.target.value).toISOString() : undefined })}
          />
        </label>

        <label>
          Search
          <input
            type="text"
            className="filters-input"
            placeholder="Free text..."
            value={filters.q ?? ""}
            onChange={(e) => set({ q: e.target.value || undefined })}
          />
        </label>

        {hasFilters && (
          <button type="button" className="secondary" onClick={clearFilters}>
            Clear filters
          </button>
        )}
      </div>

      {isLoading && <p className="muted">Loading...</p>}
      {error && <div className="error-box">Failed to load audit log.</div>}

      {!isLoading && rows.length === 0 && (
        <div style={{ padding: "2rem", textAlign: "center" }}>
          <p className="muted">No audit entries found.</p>
          {hasFilters && (
            <p className="muted small">Try clearing some filters to see more results.</p>
          )}
        </div>
      )}

      {rows.length > 0 && (
        <table className="data-table">
          <thead>
            <tr>
              <th>When</th>
              <th>Actor</th>
              <th>Action</th>
              <th>Entity type</th>
              <th>Entity ID</th>
              <th>Details</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const linkFn = row.entity_id ? ENTITY_LINKS[row.entity_type] : undefined;
              return (
                <tr key={row.id}>
                  <td className="mono small">{new Date(row.created_at).toLocaleString()}</td>
                  <td>{row.actor ?? <span className="muted">system</span>}</td>
                  <td><code>{row.action}</code></td>
                  <td>{row.entity_type}</td>
                  <td>
                    {linkFn && row.entity_id ? (
                      <Link to={linkFn(row.entity_id)} className="row-link-anchor">
                        {shortId(row.entity_id)}
                      </Link>
                    ) : (
                      <span className="muted mono">{shortId(row.entity_id)}</span>
                    )}
                  </td>
                  <td>
                    <DetailsCell details={row.details} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      <div style={{ display: "flex", alignItems: "center", gap: "1rem", marginTop: "1rem", flexWrap: "wrap" }}>
        <span className="muted small">
          Showing {offset + 1}&ndash;{Math.min(offset + rows.length, count)} of {count}
        </span>

        <button
          type="button"
          className="secondary"
          disabled={offset === 0}
          onClick={() => setFilters((prev) => ({ ...prev, offset: Math.max(0, (prev.offset ?? 0) - limit) }))}
        >
          Prev
        </button>

        <button
          type="button"
          className="secondary"
          disabled={!data?.has_more}
          onClick={() => setFilters((prev) => ({ ...prev, offset: (prev.offset ?? 0) + limit }))}
        >
          Next
        </button>

        <label className="muted small">
          Per page{" "}
          <select
            className="filters-input"
            value={limit}
            onChange={(e) => setFilters((prev) => ({ ...prev, limit: Number(e.target.value), offset: 0 }))}
          >
            {PAGE_SIZES.map((n) => (
              <option key={n} value={n}>{n}</option>
            ))}
          </select>
        </label>
      </div>
    </div>
  );
}
