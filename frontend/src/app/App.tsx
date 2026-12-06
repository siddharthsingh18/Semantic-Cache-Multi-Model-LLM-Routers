import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { AuroraBackground } from "../components";
import { AskPage } from "../features/ask/AskPage";
import { DesignPage } from "../features/design/DesignPage";
import { LogPage } from "../features/log/LogPage";
import { OverviewPage } from "../features/overview/OverviewPage";
import { SettingsPage } from "../features/settings/SettingsPage";
import { createQueryClient } from "../lib/queryClient";
import { AppShell } from "./AppShell";

interface AppProps {
  queryClient?: QueryClient;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<AppShell />} path="/">
        <Route element={<OverviewPage />} index />
        <Route element={<AskPage />} path="ask" />
        <Route element={<LogPage />} path="log" />
        <Route element={<SettingsPage />} path="settings" />
      </Route>
      <Route element={<DesignPage />} path="/design" />
    </Routes>
  );
}

export function App({ queryClient }: AppProps) {
  const [defaultClient] = useState(createQueryClient);

  return (
    <QueryClientProvider client={queryClient ?? defaultClient}>
      <AuroraBackground />
      <BrowserRouter
        future={{
          v7_startTransition: true,
          v7_relativeSplatPath: true,
        }}
      >
        <AppRoutes />
      </BrowserRouter>
    </QueryClientProvider>
  );
}
