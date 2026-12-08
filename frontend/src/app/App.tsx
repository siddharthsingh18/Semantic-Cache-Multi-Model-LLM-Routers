import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useState } from "react";
import { Route, Routes } from "react-router-dom";
import { AuroraBackground, BrandMark, GlassCard, PerfDebugOverlay, Skeleton } from "../components";
import { AskPage } from "../features/ask/AskPage";
import { LogPage } from "../features/log/LogPage";
import { OverviewPage } from "../features/overview/OverviewPage";
import { SettingsPage } from "../features/settings/SettingsPage";
import { WelcomePage } from "../features/welcome/WelcomePage";
import { useSharedLightModel } from "../lib/lightModel";
import { syncMoodController, useMoodController } from "../lib/moodStore";
import { useMotionSettings } from "../lib/motionStore";
import { createQueryClient } from "../lib/queryClient";
import { useStartupSequence } from "../lib/startupSequence";
import styles from "./App.module.css";
import { AppShell } from "./AppShell";
import { TransitionBrowserRouter, TransitionProvider } from "./TransitionRouter";

const DesignPage = lazy(() =>
  import("../features/design/DesignPage").then((m) => ({ default: m.DesignPage })),
);

function RouteLoadingFallback() {
  return (
    <div aria-busy="true" aria-label="Loading view" style={{ minHeight: "70vh" }}>
      <GlassCard>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "var(--space-3)",
            marginBottom: "var(--space-3)",
          }}
        >
          <BrandMark animated decorative loading size={28} />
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
  const qc = useQueryClient();
  useMoodController(qc);

  return (
    <TransitionProvider>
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
    </TransitionProvider>
  );
}

export function App({ queryClient }: AppProps) {
  const [defaultClient] = useState(createQueryClient);
  const resolvedClient = queryClient ?? defaultClient;
  useState(() => syncMoodController(resolvedClient));
  useMotionSettings();
  const { phase, skip } = useStartupSequence();
  useSharedLightModel();

  return (
    <QueryClientProvider client={resolvedClient}>
      <AuroraBackground />
      {phase === "running" && (
        <button
          className={styles.skipStartupBtn}
          data-testid="skip-startup"
          onClick={skip}
          type="button"
        >
          Skip intro
        </button>
      )}
      <TransitionBrowserRouter>
        <AppRoutes />
      </TransitionBrowserRouter>
      <PerfDebugOverlay />
    </QueryClientProvider>
  );
}
