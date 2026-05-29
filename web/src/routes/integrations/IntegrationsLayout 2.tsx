import { NavLink, Outlet } from "react-router-dom";

const TABS = [
  { to: "/integrations/api-keys", label: "API Keys" },
  { to: "/integrations/webhooks", label: "Webhooks" },
  { to: "/integrations/deliveries", label: "Delivery History" },
];

export function IntegrationsLayout() {
  return (
    <div>
      <div className="page-header">
        <h1>Integrations</h1>
      </div>
      <nav className="catalog-tabs">
        {TABS.map((t) => (
          <NavLink
            key={t.to}
            to={t.to}
            end
            className={({ isActive }) =>
              "catalog-tab" + (isActive ? " catalog-tab-active" : "")
            }
          >
            {t.label}
          </NavLink>
        ))}
      </nav>
      <div className="catalog-body">
        <Outlet />
      </div>
    </div>
  );
}
