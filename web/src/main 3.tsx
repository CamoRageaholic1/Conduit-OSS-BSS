import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";

import { App } from "./App";
import { AuthProvider } from "./auth/AuthContext";
import "./styles/global.css";
import "./customer/styles/portal.css";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Conduit API responses don't change often during an admin session.
      // Refetch on focus + every 30s is enough for a workflow-status UI;
      // we'll opt specific queries into shorter refresh later if needed.
      staleTime: 30_000,
      refetchOnWindowFocus: true,
    },
  },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthProvider>
          <App />
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
