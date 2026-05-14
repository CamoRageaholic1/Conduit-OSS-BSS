import { NavLink, Outlet } from "react-router-dom";

import { useAuth } from "../auth/AuthContext";

const navLinkStyle = ({ isActive }: { isActive: boolean }) => ({
  padding: "0.5rem 0.75rem",
  borderRadius: "0.375rem",
  color: isActive ? "white" : "#cbd5e1",
  background: isActive ? "#0f172a" : "transparent",
  textDecoration: "none",
  fontWeight: isActive ? 600 : 400,
});

export function Layout() {
  const { user, logout } = useAuth();
  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-brand">Conduit</div>
        <nav className="app-nav">
          <NavLink to="/" end style={navLinkStyle}>Dashboard</NavLink>
          <NavLink to="/accounts" style={navLinkStyle}>Accounts</NavLink>
          <NavLink to="/orders/new" style={navLinkStyle}>New Order</NavLink>
          <NavLink to="/workflows/provisioning" style={navLinkStyle}>Workflows</NavLink>
        </nav>
        <div className="app-user">
          {user ? (
            <>
              <span className="muted small">
                {user.display_name || user.email}{" "}
                <span className={`badge badge-${user.role}`}>{user.role}</span>
              </span>
              <button type="button" className="small-btn" onClick={logout}>
                Sign out
              </button>
            </>
          ) : null}
        </div>
      </header>
      <main className="app-main">
        <Outlet />
      </main>
    </div>
  );
}
