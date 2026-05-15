import { NavLink, Outlet } from "react-router-dom";

const TABS = [
  { to: "/catalog/products", label: "Products" },
  { to: "/catalog/categories", label: "Categories" },
  { to: "/catalog/bundles", label: "Bundles" },
  { to: "/catalog/discounts", label: "Discounts" },
  { to: "/catalog/fees", label: "Fees" },
];

export function CatalogLayout() {
  return (
    <div>
      <div className="page-header">
        <h1>Catalog</h1>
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
