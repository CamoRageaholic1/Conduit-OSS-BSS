import { Routes, Route, Navigate } from "react-router-dom";

import { RequireAuth } from "./auth/RequireAuth";
import { Layout } from "./components/Layout";
import { Dashboard } from "./routes/Dashboard";
import { AccountsList } from "./routes/AccountsList";
import { AccountDetail } from "./routes/AccountDetail";
import { Login } from "./routes/Login";
import { NewOrder } from "./routes/NewOrder";
import { WorkflowRuns } from "./routes/WorkflowRuns";
import { WorkflowDetail } from "./routes/WorkflowDetail";
import { TicketsList } from "./routes/TicketsList";
import { TicketDetail } from "./routes/TicketDetail";
import { NewTicket } from "./routes/NewTicket";
import { TechniciansList } from "./routes/TechniciansList";
import { TechnicianNew } from "./routes/TechnicianNew";
import { TechnicianDetail } from "./routes/TechnicianDetail";
import { DispatchBoard } from "./routes/DispatchBoard";
import { DispatchDetail } from "./routes/DispatchDetail";

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route
        element={
          <RequireAuth>
            <Layout />
          </RequireAuth>
        }
      >
        <Route index element={<Dashboard />} />
        <Route path="accounts" element={<AccountsList />} />
        <Route path="accounts/:id" element={<AccountDetail />} />
        <Route path="orders/new" element={<NewOrder />} />
        <Route path="workflows" element={<Navigate to="/workflows/provisioning" replace />} />
        <Route path="workflows/:kind" element={<WorkflowRuns />} />
        <Route path="workflows/:kind/:id" element={<WorkflowDetail />} />
        <Route path="tickets" element={<TicketsList />} />
        <Route path="tickets/new" element={<NewTicket />} />
        <Route path="tickets/:id" element={<TicketDetail />} />
        <Route path="technicians" element={<TechniciansList />} />
        <Route path="technicians/new" element={<TechnicianNew />} />
        <Route path="technicians/:id" element={<TechnicianDetail />} />
        <Route path="dispatch" element={<DispatchBoard />} />
        <Route path="dispatch/:id" element={<DispatchDetail />} />
        <Route path="*" element={<div style={{ padding: "2rem" }}>Not found</div>} />
      </Route>
    </Routes>
  );
}
