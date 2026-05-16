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
import { TechnicianCalendar } from "./routes/TechnicianCalendar";
import { DispatchBoard } from "./routes/DispatchBoard";
import { DispatchDetail } from "./routes/DispatchDetail";
import { InventoryDashboard } from "./routes/inventory/InventoryDashboard";
import { InventoryList } from "./routes/inventory/InventoryList";
import { ItemDetail } from "./routes/inventory/ItemDetail";
import { Transactions } from "./routes/inventory/Transactions";
import { AuditLog } from "./routes/inventory/AuditLog";
import { CatalogLayout } from "./routes/catalog/CatalogLayout";
import { Products } from "./routes/catalog/Products";
import { ProductDetail } from "./routes/catalog/ProductDetail";
import { Categories } from "./routes/catalog/Categories";
import { Bundles } from "./routes/catalog/Bundles";
import { BundleDetail } from "./routes/catalog/BundleDetail";
import { Discounts } from "./routes/catalog/Discounts";
import { DiscountDetail } from "./routes/catalog/DiscountDetail";
import { Fees } from "./routes/catalog/Fees";
import { Analytics } from "./routes/Analytics";
import { SystemAuditLog } from "./routes/SystemAuditLog";
import { IncidentsList } from "./routes/IncidentsList";
import { IncidentDetail } from "./routes/IncidentDetail";
import { NewIncident } from "./routes/NewIncident";
import { Settings } from "./routes/Settings";
import { Reports } from "./routes/Reports";
import { ReportDetail } from "./routes/ReportDetail";
import { CoverageAreas } from "./routes/CoverageAreas";
import { CoverageAreaDetail } from "./routes/CoverageAreaDetail";
import { NewCoverageArea } from "./routes/NewCoverageArea";
import { UsersList } from "./routes/UsersList";
import { UserNew } from "./routes/UserNew";
import { UserDetail } from "./routes/UserDetail";
import { IntegrationsLayout } from "./routes/integrations/IntegrationsLayout";
import { ApiKeysList } from "./routes/integrations/ApiKeysList";
import { NewApiKey } from "./routes/integrations/NewApiKey";
import { WebhookSubscriptionsList } from "./routes/integrations/WebhookSubscriptionsList";
import { NewWebhookSubscription } from "./routes/integrations/NewWebhookSubscription";
import { WebhookDeliveries } from "./routes/integrations/WebhookDeliveries";
import { TemplatesList } from "./routes/communications/TemplatesList";
import { TemplateDetail } from "./routes/communications/TemplateDetail";
import { NewTemplate } from "./routes/communications/NewTemplate";
import { SendsHistory } from "./routes/communications/SendsHistory";
import { KnowledgeBase } from "./routes/kb/KnowledgeBase";
import { ArticleDetail as KbArticleDetail } from "./routes/kb/ArticleDetail";
import { NewArticle as NewKbArticle } from "./routes/kb/NewArticle";
import { EditArticle as EditKbArticle } from "./routes/kb/EditArticle";
import { CustomerAuthProvider } from "./customer/auth/CustomerAuthContext";
import { CustomerRequireAuth } from "./customer/auth/CustomerRequireAuth";
import { CustomerLayout } from "./customer/CustomerLayout";
import { LoginScreen } from "./customer/auth/LoginScreen";
import { ResetPasswordScreen } from "./customer/auth/ResetPasswordScreen";
import { CustomerDashboard } from "./customer/routes/Dashboard";
import { AccountScreen } from "./customer/routes/Account";
import { InvoicesScreen } from "./customer/routes/Invoices";
import { InvoiceDetailScreen } from "./customer/routes/InvoiceDetail";
import { SubscriptionsScreen } from "./customer/routes/Subscriptions";
import { TicketsScreen } from "./customer/routes/Tickets";
import { TicketDetailScreen } from "./customer/routes/TicketDetail";
import { NewTicketScreen } from "./customer/routes/NewTicket";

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
        <Route path="analytics" element={<Analytics />} />
        <Route path="audit" element={<SystemAuditLog />} />
        <Route path="incidents" element={<IncidentsList />} />
        <Route path="incidents/new" element={<NewIncident />} />
        <Route path="incidents/:id" element={<IncidentDetail />} />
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
        <Route path="technicians/:id/calendar" element={<TechnicianCalendar />} />
        <Route path="dispatch" element={<DispatchBoard />} />
        <Route path="dispatch/:id" element={<DispatchDetail />} />
        <Route path="inventory" element={<Navigate to="/inventory/dashboard" replace />} />
        <Route path="inventory/dashboard" element={<InventoryDashboard />} />
        <Route path="inventory/items" element={<InventoryList />} />
        <Route path="inventory/items/:category/:id" element={<ItemDetail />} />
        <Route path="inventory/transactions" element={<Transactions />} />
        <Route path="inventory/audit" element={<AuditLog />} />
        <Route path="settings" element={<Settings />} />
        <Route path="reports" element={<Reports />} />
        <Route path="reports/:name" element={<ReportDetail />} />
        <Route path="coverage-areas" element={<CoverageAreas />} />
        <Route path="coverage-areas/new" element={<NewCoverageArea />} />
        <Route path="coverage-areas/:id" element={<CoverageAreaDetail />} />
        <Route path="users" element={<UsersList />} />
        <Route path="users/new" element={<UserNew />} />
        <Route path="users/:id" element={<UserDetail />} />
        <Route path="integrations" element={<IntegrationsLayout />}>
          <Route index element={<Navigate to="/integrations/api-keys" replace />} />
          <Route path="api-keys" element={<ApiKeysList />} />
          <Route path="api-keys/new" element={<NewApiKey />} />
          <Route path="webhooks" element={<WebhookSubscriptionsList />} />
          <Route path="webhooks/new" element={<NewWebhookSubscription />} />
          <Route path="deliveries" element={<WebhookDeliveries />} />
        </Route>
        <Route path="communications">
          <Route index element={<Navigate to="/communications/templates" replace />} />
          <Route path="templates" element={<TemplatesList />} />
          <Route path="templates/new" element={<NewTemplate />} />
          <Route path="templates/:id" element={<TemplateDetail />} />
          <Route path="sends" element={<SendsHistory />} />
        </Route>
        <Route path="kb">
          <Route index element={<KnowledgeBase />} />
          <Route path="new" element={<NewKbArticle />} />
          <Route path=":slug" element={<KbArticleDetail />} />
          <Route path=":slug/edit" element={<EditKbArticle />} />
        </Route>
        <Route path="catalog" element={<CatalogLayout />}>
          <Route index element={<Navigate to="/catalog/products" replace />} />
          <Route path="products" element={<Products />} />
          <Route path="products/:id" element={<ProductDetail />} />
          <Route path="categories" element={<Categories />} />
          <Route path="bundles" element={<Bundles />} />
          <Route path="bundles/:id" element={<BundleDetail />} />
          <Route path="discounts" element={<Discounts />} />
          <Route path="discounts/:id" element={<DiscountDetail />} />
          <Route path="fees" element={<Fees />} />
        </Route>
        <Route path="*" element={<div style={{ padding: "2rem" }}>Not found</div>} />
      </Route>

      {/* ── customer portal ──────────────────────────────────────── */}
      <Route
        path="customer/*"
        element={
          <CustomerAuthProvider>
            <Routes>
              <Route path="login" element={<LoginScreen />} />
              <Route path="reset-password" element={<ResetPasswordScreen />} />
              <Route
                element={
                  <CustomerRequireAuth>
                    <CustomerLayout />
                  </CustomerRequireAuth>
                }
              >
                <Route index element={<CustomerDashboard />} />
                <Route path="account" element={<AccountScreen />} />
                <Route path="invoices" element={<InvoicesScreen />} />
                <Route path="invoices/:id" element={<InvoiceDetailScreen />} />
                <Route path="subscriptions" element={<SubscriptionsScreen />} />
                <Route path="tickets" element={<TicketsScreen />} />
                <Route path="tickets/new" element={<NewTicketScreen />} />
                <Route path="tickets/:id" element={<TicketDetailScreen />} />
              </Route>
            </Routes>
          </CustomerAuthProvider>
        }
      />
    </Routes>
  );
}
