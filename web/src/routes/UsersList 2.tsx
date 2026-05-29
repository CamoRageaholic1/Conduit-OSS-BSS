import { useState } from "react";
import { Link } from "react-router-dom";

import { useUsers } from "../api/hooks";
import type { User, Role } from "../api/types";

export function UsersList() {
  const [role, setRole] = useState<string>("");
  const [status, setStatus] = useState<string>("");
  const [q, setQ] = useState("");

  const { data, isLoading, error } = useUsers({
    role: role || undefined,
    status: status || undefined,
    q: q || undefined,
  });

  return (
    <div>
      <div className="page-header">
        <h1>Operator Users</h1>
        <Link to="/users/new" className="primary-link">+ New user</Link>
      </div>

      <div className="filters">
        <label>
          <span className="field-label">Role</span>
          <select value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="">All</option>
            <option value="admin">admin</option>
            <option value="operator">operator</option>
            <option value="read_only">read_only</option>
          </select>
        </label>
        <label>
          <span className="field-label">Status</span>
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All</option>
            <option value="active">active</option>
            <option value="disabled">disabled</option>
          </select>
        </label>
        <label>
          <span className="field-label">Email</span>
          <input
            type="text"
            placeholder="Search by email"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="filters-input"
          />
        </label>
      </div>

      {isLoading ? (
        <div>Loading...</div>
      ) : error ? (
        <ErrorBox error={error} />
      ) : (
        <UsersTable rows={data?.data} />
      )}
    </div>
  );
}

function UsersTable({ rows }: { rows: User[] | undefined }) {
  if (!rows || rows.length === 0) {
    return <p className="muted">No users found.</p>;
  }
  return (
    <table className="data-table">
      <thead>
        <tr>
          <th>Email</th>
          <th>Name</th>
          <th>Role</th>
          <th>Status</th>
          <th>Last Login</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((u) => (
          <tr key={u.id} className="row-link">
            <td className="mono small">
              <Link to={`/users/${u.id}`} className="row-link-anchor">
                {u.email}
              </Link>
            </td>
            <td>{u.display_name ?? <span className="muted">—</span>}</td>
            <td><RoleBadge role={u.role} /></td>
            <td><StatusBadge status={u.status} /></td>
            <td className="small muted">
              {u.last_login_at ? new Date(u.last_login_at).toLocaleDateString() : "—"}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function RoleBadge({ role }: { role: Role }) {
  return (
    <span className={`badge badge-${role}`}>{role}</span>
  );
}

export function StatusBadge({ status }: { status: "active" | "disabled" }) {
  return (
    <span className={`badge badge-${status}`}>{status}</span>
  );
}

function ErrorBox({ error }: { error: unknown }) {
  const msg = error instanceof Error ? error.message : String(error);
  return <div className="error-box">Failed to load: {msg}</div>;
}
