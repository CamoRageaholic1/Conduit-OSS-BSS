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
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 64" width="220">
            <path d="M 52.78 20 A 24 24 0 1 0 52.78 44"
                  fill="none" stroke="currentColor"
                  strokeWidth="5" strokeLinecap="round" />
            <circle cx="56" cy="32" r="3.5" fill="currentColor" />
            <text x="80" y="42"
                  fontFamily="-apple-system, system-ui, Inter, sans-serif"
                  fontSize="30"
                  fontWeight="500"
                  letterSpacing="-0.02em"
                  fill="currentColor">conduit</text>
          </svg>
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
