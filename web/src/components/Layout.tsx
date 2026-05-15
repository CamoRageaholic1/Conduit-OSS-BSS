import { NavLink, Outlet } from "react-router-dom";

import { useAuth } from "../auth/AuthContext";

export function Layout() {
  const { user, logout } = useAuth();
  return (
    <div className="app-shell">
      <aside className="app-sidebar">
        <div className="app-brand">
          <img src="/brand/mark2.svg" alt="" width="28" height="28" className="app-brand-mark" />
          <span className="app-brand-name">conduit</span>
        </div>

        <nav className="app-nav">
          <NavLink to="/" end className="app-nav-link">Dashboard</NavLink>
          <NavLink to="/analytics" className="app-nav-link">Analytics</NavLink>
          <NavLink to="/accounts" className="app-nav-link">Accounts</NavLink>
          <NavLink to="/orders/new" className="app-nav-link">New Order</NavLink>
          <NavLink to="/tickets" className="app-nav-link">Tickets</NavLink>
          <NavLink to="/incidents" className="app-nav-link">Incidents</NavLink>
          <NavLink to="/dispatch" className="app-nav-link">Dispatch</NavLink>
          <NavLink to="/technicians" className="app-nav-link">Technicians</NavLink>
          <NavLink to="/inventory" className="app-nav-link">Inventory</NavLink>
          <NavLink to="/catalog/products" className="app-nav-link">Catalog</NavLink>
          <span className="app-nav-link app-nav-link-pending">Coverage Areas</span>
          <span className="app-nav-link app-nav-link-pending">Communications</span>
          <span className="app-nav-link app-nav-link-pending">Reports</span>
          <span className="app-nav-link app-nav-link-pending">Network Map</span>
          <span className="app-nav-link app-nav-link-pending">Knowledge Base</span>
          <span className="app-nav-link app-nav-link-pending">Users</span>
          <NavLink to="/workflows/provisioning" className="app-nav-link">Workflows</NavLink>
          <NavLink to="/audit" className="app-nav-link">Audit Log</NavLink>
          <span className="app-nav-link app-nav-link-pending">Integrations</span>
          <span className="app-nav-link app-nav-link-pending">Settings</span>
        </nav>

        <div className="app-user">
          {user ? (
            <>
              <div className="app-user-info">
                <div className="app-user-name">
                  {user.display_name || user.email}
                </div>
                <span className={`badge badge-${user.role}`}>{user.role}</span>
              </div>
              <button type="button" className="small-btn" onClick={logout}>
                Sign out
              </button>
            </>
          ) : null}
        </div>
      </aside>
      <main className="app-main">
        <Outlet />
      </main>
    </div>
  );
}
