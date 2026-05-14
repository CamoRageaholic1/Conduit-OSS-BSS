import { Routes, Route, Navigate } from "react-router-dom";

import { Layout } from "./components/Layout";
import { Dashboard } from "./routes/Dashboard";
import { AccountsList } from "./routes/AccountsList";
import { AccountDetail } from "./routes/AccountDetail";
import { NewOrder } from "./routes/NewOrder";
import { WorkflowRuns } from "./routes/WorkflowRuns";
import { WorkflowDetail } from "./routes/WorkflowDetail";

export function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Dashboard />} />
        <Route path="accounts" element={<AccountsList />} />
        <Route path="accounts/:id" element={<AccountDetail />} />
        <Route path="orders/new" element={<NewOrder />} />
        <Route path="workflows" element={<Navigate to="/workflows/provisioning" replace />} />
        <Route path="workflows/:kind" element={<WorkflowRuns />} />
        <Route path="workflows/:kind/:id" element={<WorkflowDetail />} />
        <Route path="*" element={<div style={{ padding: "2rem" }}>Not found</div>} />
      </Route>
    </Routes>
  );
}
