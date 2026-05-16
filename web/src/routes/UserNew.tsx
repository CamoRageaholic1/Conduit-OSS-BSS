import { useState } from "react";
import { useNavigate } from "react-router-dom";

import { useCreateUser } from "../api/hooks";
import type { Role } from "../api/types";

export function UserNew() {
  const navigate = useNavigate();
  const create = useCreateUser();
  const [tempPassword, setTempPassword] = useState<string | null>(null);
  const [createdId, setCreatedId] = useState<string | null>(null);

  const [form, setForm] = useState({
    email: "",
    display_name: "",
    role: "operator" as Role,
    password: "",
  });

  const set = (key: string) => (
    e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    create.mutate(
      {
        email: form.email,
        role: form.role,
        ...(form.display_name ? { display_name: form.display_name } : {}),
        ...(form.password ? { password: form.password } : {}),
      },
      {
        onSuccess: (res) => {
          if (res.temp_password) {
            setTempPassword(res.temp_password);
            setCreatedId(res.data.id);
          } else {
            navigate(`/users/${res.data.id}`);
          }
        },
      },
    );
  };

  if (tempPassword) {
    return (
      <div>
        <div className="page-header">
          <h1>User Created</h1>
        </div>
        <div className="form-card" style={{ maxWidth: 480 }}>
          <p>The user has been created. Copy the temporary password below and relay it to them out of band.</p>
          <p style={{ color: "var(--warn)" }}>This password will not be shown again.</p>
          <div className="temp-password-chip">
            <code className="mono">{tempPassword}</code>
            <button
              type="button"
              className="small-btn"
              onClick={() => navigator.clipboard.writeText(tempPassword)}
            >
              Copy
            </button>
          </div>
          <div className="account-actions" style={{ marginTop: "1rem" }}>
            <button
              type="button"
              className="primary"
              onClick={() => navigate(createdId ? `/users/${createdId}` : "/users")}
            >
              View User
            </button>
            <button type="button" className="small-btn" onClick={() => navigate("/users")}>
              Back to Users
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="page-header">
        <h1>New Operator User</h1>
      </div>

      <form onSubmit={onSubmit} className="form">
        <fieldset>
          <legend>Identity</legend>
          <div className="row-2">
            <div className="field">
              <label className="field-label">Email *</label>
              <input
                required
                type="email"
                value={form.email}
                onChange={set("email")}
              />
            </div>
            <div className="field">
              <label className="field-label">Display Name</label>
              <input value={form.display_name} onChange={set("display_name")} />
            </div>
          </div>
          <div className="row-2">
            <div className="field">
              <label className="field-label">Role *</label>
              <select value={form.role} onChange={set("role")}>
                <option value="operator">operator</option>
                <option value="admin">admin</option>
                <option value="read_only">read_only</option>
              </select>
            </div>
            <div className="field">
              <label className="field-label">
                Password (leave blank to auto-generate)
              </label>
              <input
                type="password"
                value={form.password}
                onChange={set("password")}
                placeholder="min 12 characters"
                minLength={12}
              />
            </div>
          </div>
        </fieldset>

        <div className="account-actions">
          <button type="submit" className="primary" disabled={create.isPending}>
            {create.isPending ? "Creating..." : "Create user"}
          </button>
          {create.error ? (
            <span className="error-box">
              {create.error instanceof Error ? create.error.message : "Create failed"}
            </span>
          ) : null}
        </div>
      </form>
    </div>
  );
}
