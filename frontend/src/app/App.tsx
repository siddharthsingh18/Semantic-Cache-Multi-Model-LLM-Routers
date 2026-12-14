import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useState } from "react";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { AuroraBackground } from "../components/AuroraBackground";
import { BrandMark } from "../components/BrandMark";
import { GlassCard } from "../components/GlassCard";
import { Skeleton } from "../components/Skeleton";
import { OverviewPage } from "../features/overview/OverviewPage";
import { applyMoodTheme, resolveMoodTheme, useMoodPreferences } from "../lib/moodStore";
import { useStats } from "../lib/queries";
import { createQueryClient } from "../lib/queryClient";
import { useMediaQuery } from "../lib/useMediaQuery";
import { AppShell } from "./AppShell";

const AskPage = lazy(() => import("../features/ask/AskPage").then((m) => ({ default: m.AskPage })));
const LogPage = lazy(() => import("../features/log/LogPage").then((m) => ({ default: m.LogPage })));
const SettingsPage = lazy(() =>
  import("../features/settings/SettingsPage").then((m) => ({ default: m.SettingsPage })),
);

const DevDesignPage = import.meta.env.DEV
  ? lazy(() => import("../features/design/DesignPage").then((m) => ({ default: m.DesignPage })))
  : null;
const DevPerfOverlay = import.meta.env.DEV
  ? lazy(() =>
      import("../features/dev/PerfDebugOverlay").then((m) => ({ default: m.PerfDebugOverlay })),
    )
  : null;

function RouteFallback() {
  return (
    <GlassCard>
      <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)" }} role="status">
        <BrandMark label="Loading Oriel" size={28} />
        <Skeleton height="1.5rem" width="12rem" />
      </div>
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
