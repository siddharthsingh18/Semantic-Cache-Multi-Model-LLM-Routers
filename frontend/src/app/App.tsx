import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useState } from "react";
import { Route, Routes } from "react-router-dom";
import { AuroraBackground, BrandMark, GlassCard, PerfDebugOverlay, Skeleton } from "../components";
import { useSharedLightModel } from "../lib/lightModel";
import { useMoodController } from "../lib/moodStore";
import { createQueryClient } from "../lib/queryClient";
import { useStartupSequence } from "../lib/startupSequence";
import styles from "./App.module.css";
import { AppShell } from "./AppShell";
import { TransitionBrowserRouter, TransitionProvider } from "./TransitionRouter";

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

  useEffect(() => {
    if (typeof window === "undefined") return;
    let warmed = false;
    const warm = () => {
      if (warmed) return;
      warmed = true;
      void import("../features/overview/OverviewPage");
      void import("../features/ask/AskPage");
      void import("../features/log/LogPage");
      void import("../features/settings/SettingsPage");
    };
    window.addEventListener("pointerdown", warm, { once: true, passive: true });
    window.addEventListener("touchstart", warm, { once: true, passive: true });
    window.addEventListener("keydown", warm, { once: true, passive: true });
    const timer = window.setTimeout(warm, 3500);
    return () => {
      window.removeEventListener("pointerdown", warm);
      window.removeEventListener("touchstart", warm);
      window.removeEventListener("keydown", warm);
      window.clearTimeout(timer);
    };
  }, []);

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
  const { phase, skip } = useStartupSequence();
  useSharedLightModel();

  return (
    <QueryClientProvider client={queryClient ?? defaultClient}>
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
