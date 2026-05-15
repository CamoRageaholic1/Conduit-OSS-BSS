import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";

import { customerApi } from "../api/customerClient";

export function ResetPasswordScreen() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const token = searchParams.get("token") ?? "";

  const [email, setEmail] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleRequest(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await customerApi.post("/customer/request-password-reset", { email });
      setMsg("If that email is on file, you will receive reset instructions.");
    } catch {
      setMsg("If that email is on file, you will receive reset instructions.");
    } finally {
      setBusy(false);
    }
  }

  async function handleReset(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await customerApi.post("/customer/reset-password", { token, new_password: newPassword });
      navigate("/customer/login", { replace: true });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Reset failed. The link may have expired.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="portal-login-wrapper">
      <div className="portal-login-card">
        <h1 className="portal-login-heading">
          {token ? "Set new password" : "Reset your password"}
        </h1>

        {msg ? <div className="portal-alert portal-alert-info">{msg}</div> : null}
        {error ? <div className="portal-alert portal-alert-error">{error}</div> : null}

        {token ? (
          <form onSubmit={handleReset} className="portal-form">
            <label className="portal-label">
              New password
              <input
                type="password"
                className="portal-input"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                minLength={8}
                required
              />
            </label>
            <button type="submit" className="portal-btn portal-btn-primary" disabled={busy}>
              {busy ? "Updating…" : "Set password"}
            </button>
          </form>
        ) : (
          <form onSubmit={handleRequest} className="portal-form">
            <label className="portal-label">
              Email
              <input
                type="email"
                className="portal-input"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </label>
            <button type="submit" className="portal-btn portal-btn-primary" disabled={busy}>
              {busy ? "Sending…" : "Send reset link"}
            </button>
          </form>
        )}

        <div style={{ textAlign: "center", marginTop: "1rem" }}>
          <a href="/customer/login">Back to sign in</a>
        </div>
      </div>
    </div>
  );
}
