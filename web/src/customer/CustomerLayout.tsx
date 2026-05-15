import { NavLink, Outlet } from "react-router-dom";

import { useCustomerAuth } from "./auth/CustomerAuthContext";

export function CustomerLayout() {
  const { user, logout } = useCustomerAuth();

  return (
    <div className="portal-shell">
      <header className="portal-header">
        <div className="portal-header-brand">
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="24" height="24" aria-hidden="true">
            <path d="M 52.78 20 A 24 24 0 1 0 52.78 44" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" />
            <circle cx="56" cy="32" r="3.5" fill="currentColor" />
          </svg>
          <span>conduit</span>
        </div>

        <nav className="portal-nav">
          <NavLink to="/customer" end className="portal-nav-link">Home</NavLink>
          <NavLink to="/customer/account" className="portal-nav-link">Account</NavLink>
          <NavLink to="/customer/invoices" className="portal-nav-link">Bills</NavLink>
          <NavLink to="/customer/tickets" className="portal-nav-link">Support</NavLink>
        </nav>

        <div className="portal-header-user">
          {user ? (
            <>
              <span className="portal-user-email">{user.email}</span>
              <button type="button" className="portal-btn portal-btn-sm" onClick={logout}>
                Sign out
              </button>
            </>
          ) : null}
        </div>
      </header>

      <main className="portal-main">
        <Outlet />
      </main>

      <footer className="portal-footer">
        <span>Questions? Call us or open a support ticket above.</span>
      </footer>
    </div>
  );
}
