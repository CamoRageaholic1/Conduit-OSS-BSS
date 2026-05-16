import { useState } from "react";
import { useParams, Link } from "react-router-dom";

import {
  useUser,
  usePatchUser,
  useDisableUser,
  useEnableUser,
  useResetUserPassword,
} from "../api/hooks";
import { useAuth } from "../auth/AuthContext";
import type { Role } from "../api/types";

export function UserDetail() {
  const { id } = useParams<{ id: string }>();
  const { user: me } = useAuth();

  const { data, isLoading, error } = useUser(id);
  const patch = usePatchUser();
  const disable = useDisableUser();
  const enable = useEnableUser();
  const resetPw = useResetUserPassword();

  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ email: "", display_name: "", role: "" as Role });
  const [tempPassword, setTempPassword] = useState<string | null>(null);
  const [confirmDisable, setConfirmDisable] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  if (isLoading) return <div>Loading...</div>;
  if (error || !data) return <div className="error-box">User not found</div>;

  const user = data.data;

  const startEdit = () => {
    setForm({ email: user.email, display_name: user.display_name ?? "", role: user.role });
    setEditing(true);
  };

  const submitEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!id) return;
    patch.mutate(
      {
        id,
        input: {
          email: form.email || undefined,
          display_name: form.display_name || null,
          role: form.role || undefined,
        },
      },
      { onSuccess: () => setEditing(false) },
    );
  };

  const handleDisable = () => {
    if (!id) return;
    disable.mutate(id, { onSuccess: () => setConfirmDisable(false) });
  };

  const handleEnable = () => {
    if (!id) return;
    enable.mutate(id);
  };

  const handleResetPassword = () => {
    if (!id) return;
    resetPw.mutate(id, {
      onSuccess: (res) => {
        setTempPassword(res.temp_password);
        setConfirmReset(false);
      },
    });
  };

  const set = (key: string) => (
    e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const isSelf = me?.id === user.id;

  return (
    <div>
      <div className="page-header">
        <h1>{user.display_name ?? user.email}</h1>
        <Link to="/users" className="primary-link">Back to users</Link>
      </div>

      {tempPassword && (
        <div className="form-card" style={{ maxWidth: 480, marginBottom: "1.5rem" }}>
          <p style={{ color: "var(--warn)" }}>New temporary password (shown once):</p>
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
          <button
            type="button"
            className="small-btn"
            style={{ marginTop: "0.5rem" }}
            onClick={() => setTempPassword(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      {editing ? (
        <form onSubmit={submitEdit} className="form">
          <fieldset>
            <legend>Edit User</legend>
            <div className="row-2">
              <div className="field">
                <label className="field-label">Email</label>
                <input type="email" value={form.email} onChange={set("email")} />
              </div>
              <div className="field">
                <label className="field-label">Display Name</label>
                <input value={form.display_name} onChange={set("display_name")} />
              </div>
            </div>
            <div className="row-2">
              <div className="field">
                <label className="field-label">Role</label>
                <select value={form.role} onChange={set("role")} disabled={isSelf}>
                  <option value="operator">operator</option>
                  <option value="admin">admin</option>
                  <option value="read_only">read_only</option>
                </select>
                {isSelf && <p className="muted small">Cannot change your own role.</p>}
              </div>
            </div>
          </fieldset>
          <div className="account-actions">
            <button type="submit" className="primary" disabled={patch.isPending}>
              {patch.isPending ? "Saving..." : "Save changes"}
            </button>
            <button type="button" className="small-btn" onClick={() => setEditing(false)}>
              Cancel
            </button>
            {patch.error && (
              <span className="error-box">
                {patch.error instanceof Error ? patch.error.message : "Save failed"}
              </span>
            )}
          </div>
        </form>
      ) : (
        <div className="detail-grid" style={{ marginTop: "1rem" }}>
          <table className="data-table" style={{ maxWidth: 480 }}>
            <tbody>
              <tr><td className="muted">Email</td><td className="mono small">{user.email}</td></tr>
              <tr><td className="muted">Display Name</td><td>{user.display_name ?? "—"}</td></tr>
              <tr><td className="muted">Role</td><td><span className={`badge badge-${user.role}`}>{user.role}</span></td></tr>
              <tr><td className="muted">Status</td><td><span className={`badge badge-${user.status}`}>{user.status}</span></td></tr>
              <tr><td className="muted">Last Login</td><td>{user.last_login_at ? new Date(user.last_login_at).toLocaleString() : "—"}</td></tr>
              <tr><td className="muted">Created</td><td>{new Date(user.created_at).toLocaleString()}</td></tr>
            </tbody>
          </table>

          <div className="account-actions" style={{ marginTop: "1rem" }}>
            <button type="button" className="primary" onClick={startEdit}>
              Edit user
            </button>

            {user.status === "active" ? (
              confirmDisable ? (
                <>
                  <span className="muted small">Confirm disable?</span>
                  <button
                    type="button"
                    className="primary"
                    style={{ background: "var(--bad)" }}
                    onClick={handleDisable}
                    disabled={disable.isPending}
                  >
                    {disable.isPending ? "Disabling..." : "Yes, disable"}
                  </button>
                  <button type="button" className="small-btn" onClick={() => setConfirmDisable(false)}>
                    Cancel
                  </button>
                </>
              ) : (
                <button type="button" className="small-btn" onClick={() => setConfirmDisable(true)}>
                  Disable account
                </button>
              )
            ) : (
              <button
                type="button"
                className="small-btn"
                onClick={handleEnable}
                disabled={enable.isPending}
              >
                {enable.isPending ? "Enabling..." : "Re-enable account"}
              </button>
            )}

            {confirmReset ? (
              <>
                <span className="muted small">This will invalidate the current password.</span>
                <button
                  type="button"
                  className="primary"
                  onClick={handleResetPassword}
                  disabled={resetPw.isPending}
                >
                  {resetPw.isPending ? "Resetting..." : "Yes, reset password"}
                </button>
                <button type="button" className="small-btn" onClick={() => setConfirmReset(false)}>
                  Cancel
                </button>
              </>
            ) : (
              <button type="button" className="small-btn" onClick={() => setConfirmReset(true)}>
                Reset password
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
