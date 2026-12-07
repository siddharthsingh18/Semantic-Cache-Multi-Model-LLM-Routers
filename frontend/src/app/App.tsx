import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { lazy, Suspense, useState } from "react";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { AuroraBackground, BrandMark, GlassCard, Skeleton } from "../components";
import { useSharedLightModel } from "../lib/lightModel";
import { createQueryClient } from "../lib/queryClient";
import { AppShell } from "./AppShell";

const OverviewPage = lazy(() =>
  import("../features/overview/OverviewPage").then((m) => ({ default: m.OverviewPage })),
);
const AskPage = lazy(() => import("../features/ask/AskPage").then((m) => ({ default: m.AskPage })));
const LogPage = lazy(() => import("../features/log/LogPage").then((m) => ({ default: m.LogPage })));
const SettingsPage = lazy(() =>
  import("../features/settings/SettingsPage").then((m) => ({ default: m.SettingsPage })),
);
const DesignPage = lazy(() =>
  import("../features/design/DesignPage").then((m) => ({ default: m.DesignPage })),
);
const WelcomePage = lazy(() =>
  import("../features/welcome/WelcomePage").then((m) => ({ default: m.WelcomePage })),
);

function RouteLoadingFallback() {
  return (
    <div aria-busy="true" aria-label="Loading view">
      <GlassCard>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "var(--space-3)",
            marginBottom: "var(--space-3)",
          }}
        >
          <BrandMark animated decorative size={28} />
          <Skeleton height="1.75rem" variant="text" width="12rem" />
        </div>
        <Skeleton height="10rem" variant="rect" />
      </GlassCard>
    </div>
  );
}

interface AppProps {
  queryClient?: QueryClient;
}

export function AppRoutes() {
  return (
    <Suspense fallback={<RouteLoadingFallback />}>
      <Routes>
        <Route element={<AppShell />} path="/">
          <Route element={<OverviewPage />} index />
          <Route element={<AskPage />} path="ask" />
          <Route element={<LogPage />} path="log" />
          <Route element={<SettingsPage />} path="settings" />
        </Route>
        <Route element={<DesignPage />} path="/design" />
        <Route element={<WelcomePage />} path="/welcome" />
      </Routes>
    </Suspense>
  );
}

export function App({ queryClient }: AppProps) {
  const [defaultClient] = useState(createQueryClient);
  useSharedLightModel();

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
