import { NavLink, Outlet } from "react-router-dom";

const navLinkStyle = ({ isActive }: { isActive: boolean }) => ({
  padding: "0.5rem 0.75rem",
  borderRadius: "0.375rem",
  color: isActive ? "white" : "#cbd5e1",
  background: isActive ? "#0f172a" : "transparent",
  textDecoration: "none",
  fontWeight: isActive ? 600 : 400,
});

export function Layout() {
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
      </header>
      <main className="app-main">
        <Outlet />
      </main>
    </div>
  );
}
