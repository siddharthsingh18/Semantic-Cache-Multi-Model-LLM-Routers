import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useState } from "react";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { AuroraBackground } from "../components/AuroraBackground";
import { GlassCard } from "../components/GlassCard";
import { Skeleton } from "../components/Skeleton";
import { Spinner } from "../components/Spinner";
import { OverviewPage } from "../features/overview/OverviewPage";
import { applyMoodTheme, resolveMoodTheme, useMoodPreferences } from "../lib/moodStore";
import { useStats } from "../lib/queries";
import { createQueryClient } from "../lib/queryClient";
import { useMediaQuery } from "../lib/useMediaQuery";
import { AppShell } from "./AppShell";

const AskPage = lazy(() => import("../features/ask/AskPage").then((m) => ({ default: m.AskPage })));
const LogPage = lazy(() => import("../features/log/LogPage").then((m) => ({ default: m.LogPage })));
const ReviewPage = lazy(() =>
  import("../features/review/ReviewPage").then((m) => ({ default: m.ReviewPage })),
);
const AnalyticsPage = lazy(() =>
  import("../features/analytics/AnalyticsPage").then((m) => ({ default: m.AnalyticsPage })),
);
const SettingsPage = lazy(() =>
  import("../features/settings/SettingsPage").then((m) => ({ default: m.SettingsPage })),
);
const NotFoundPage = lazy(() =>
  import("../features/notfound/NotFoundPage").then((m) => ({ default: m.NotFoundPage })),
);

const DevDesignPage = import.meta.env.DEV
  ? lazy(() => import("../features/design/DesignPage").then((m) => ({ default: m.DesignPage })))
  : null;
const DevLabPage = import.meta.env.DEV
  ? lazy(() => import("../features/dev/MotionLabPage").then((m) => ({ default: m.MotionLabPage })))
  : null;
const DevOrbLabPage = import.meta.env.DEV
  ? lazy(() => import("../features/dev/OrbLabPage").then((m) => ({ default: m.OrbLabPage })))
  : null;
const DevPerfOverlay = import.meta.env.DEV
  ? lazy(() =>
      import("../features/dev/PerfDebugOverlay").then((m) => ({ default: m.PerfDebugOverlay })),
    )
  : null;

function RouteFallback() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading view"
      role="status"
      style={{ display: "flex", flexDirection: "column", gap: "var(--space-5)" }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)" }}>
        <Spinner size="sm" />
        <Skeleton height="2.25rem" width="14rem" />
      </div>
      <GlassCard tint="violet">
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
          <Skeleton height="1rem" width="9rem" />
          <Skeleton height="2.5rem" width="18rem" />
          <Skeleton height="6.5rem" variant="rect" />
        </div>
      </GlassCard>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(12rem, 1fr))",
          gap: "var(--space-4)",
        }}
      >
        <GlassCard>
          <Skeleton height="5.5rem" variant="rect" />
        </GlassCard>
        <GlassCard>
          <Skeleton height="5.5rem" variant="rect" />
        </GlassCard>
      </div>
    </div>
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
          <Route element={<ReviewPage />} path="review" />
          <Route element={<AnalyticsPage />} path="analytics" />
          <Route element={<SettingsPage />} path="settings" />
          <Route element={<NotFoundPage />} path="*" />
        </Route>
        {DevDesignPage && <Route element={<DevDesignPage />} path="/design" />}
        {DevLabPage && <Route element={<DevLabPage />} path="/lab" />}
        {DevOrbLabPage && <Route element={<DevOrbLabPage />} path="/lab/orb" />}
      </Routes>
    </Suspense>
  );
}

interface AppProps {
  queryClient?: QueryClient;
}

function MoodThemeSync() {
  const stats = useStats();
  const prefs = useMoodPreferences();
  const osLight = useMediaQuery("(prefers-color-scheme: light)");

  useEffect(() => {
    const sync = () => {
      applyMoodTheme(resolveMoodTheme(stats.data, prefs, { osLight }));
    };
    sync();
    if (prefs.appearance === "time-of-day" && prefs.mood === "auto") {
      const id = window.setInterval(sync, 60_000);
      return () => {
        window.clearInterval(id);
      };
    }
    return undefined;
  }, [stats.data, prefs, osLight]);

  return null;
}

export function App({ queryClient }: AppProps) {
  const [client] = useState(createQueryClient);
  const resolvedClient = queryClient ?? client;

  return (
    <QueryClientProvider client={resolvedClient}>
      <MoodThemeSync />
      <AuroraBackground />
      {DevPerfOverlay && (
        <Suspense fallback={null}>
          <DevPerfOverlay />
        </Suspense>
      )}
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
