import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { useCustomerAuth } from "./CustomerAuthContext";

export function LoginScreen() {
  const { login, error } = useCustomerAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string })?.from ?? "/customer";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await login(email, password);
      navigate(from, { replace: true });
    } catch {
      // error displayed via context
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="portal-login-wrapper">
      <div className="portal-login-card">
        <div className="portal-brand">
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="32" height="32" aria-hidden="true">
            <path d="M 52.78 20 A 24 24 0 1 0 52.78 44" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" />
            <circle cx="56" cy="32" r="3.5" fill="currentColor" />
          </svg>
          <span>conduit</span>
        </div>

        <h1 className="portal-login-heading">Sign in to your account</h1>

        {error ? <div className="portal-alert portal-alert-error">{error}</div> : null}

        <form onSubmit={handleSubmit} className="portal-form">
          <label className="portal-label">
            Email
            <input
              type="email"
              className="portal-input"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              required
            />
          </label>

          <label className="portal-label">
            Password
            <input
              type="password"
              className="portal-input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
            />
          </label>

          <div className="portal-forgot">
            <a href="/customer/reset-password">Forgot password?</a>
          </div>

          <button type="submit" className="portal-btn portal-btn-primary" disabled={busy}>
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </form>
      </div>
    </div>
  );
}
