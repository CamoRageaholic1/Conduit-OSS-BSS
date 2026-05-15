import { useState, type FormEvent } from "react";
import { Navigate, useLocation } from "react-router-dom";

import { useAuth } from "../auth/AuthContext";

export function Login() {
  const { user, login, error } = useAuth();
  const location = useLocation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Where we were trying to go before being bounced to /login.
  const redirectTo =
    (location.state as { from?: string } | null)?.from ?? "/";

  if (user) return <Navigate to={redirectTo} replace />;

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await login(email, password);
    } catch {
      // Error surfaced via useAuth's `error`.
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="login-page">
      <div className="login-stack">
        <div className="login-brand" aria-hidden="true">
          <img src="/brand/logo2.svg" alt="Conduit" width="220" />
        </div>
        <form onSubmit={onSubmit} className="login-card">
          <p className="muted">Sign in to continue.</p>
        <label className="field">
          <span className="field-label">Email</span>
          <input
            type="email"
            required
            autoFocus
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="username"
          />
        </label>
        <label className="field">
          <span className="field-label">Password</span>
          <input
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
          />
        </label>
        {error ? <div className="error-box">{error}</div> : null}
        <button type="submit" className="primary" disabled={submitting}>
          {submitting ? "Signing in…" : "Sign in"}
        </button>
      </form>
      </div>
    </div>
  );
}
