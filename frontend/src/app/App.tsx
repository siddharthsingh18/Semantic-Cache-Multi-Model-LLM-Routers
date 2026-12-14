import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { lazy, Suspense, useState } from "react";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { AuroraBackground, GlassCard, Skeleton } from "../components";
import { OverviewPage } from "../features/overview/OverviewPage";
import { createQueryClient } from "../lib/queryClient";
import { AppShell } from "./AppShell";

const AskPage = lazy(() => import("../features/ask/AskPage").then((m) => ({ default: m.AskPage })));
const LogPage = lazy(() => import("../features/log/LogPage").then((m) => ({ default: m.LogPage })));
const SettingsPage = lazy(() =>
  import("../features/settings/SettingsPage").then((m) => ({ default: m.SettingsPage })),
);

const DevDesignPage = import.meta.env.DEV
  ? lazy(() => import("../features/design/DesignPage").then((m) => ({ default: m.DesignPage })))
  : null;

function RouteFallback() {
  return (
    <GlassCard>
      <Skeleton height="1.5rem" width="12rem" />
    </GlassCard>
  );
}

export function AppRoutes() {
  return (
    <Suspense fallback={<RouteFallback />}>
      <Routes>
        <Route element={<AppShell />} path="/">
          <Route element={<OverviewPage />} index />
          <Route element={<AskPage />} path="ask" />
          <Route element={<LogPage />} path="log" />
          <Route element={<SettingsPage />} path="settings" />
        </Route>
        {DevDesignPage && <Route element={<DevDesignPage />} path="/design" />}
      </Routes>
    </Suspense>
  );
}

interface AppProps {
  queryClient?: QueryClient;
}

export function App({ queryClient }: AppProps) {
  const [client] = useState(createQueryClient);
  const resolvedClient = queryClient ?? client;

  return (
    <QueryClientProvider client={resolvedClient}>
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
