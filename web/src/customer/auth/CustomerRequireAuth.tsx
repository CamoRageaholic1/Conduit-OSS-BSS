import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";

import { useCustomerAuth } from "./CustomerAuthContext";

export function CustomerRequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useCustomerAuth();
  const location = useLocation();

  if (loading) {
    return <div className="portal-loading">Loading&hellip;</div>;
  }
  if (!user) {
    return <Navigate to="/customer/login" state={{ from: location.pathname }} replace />;
  }
  return <>{children}</>;
}
