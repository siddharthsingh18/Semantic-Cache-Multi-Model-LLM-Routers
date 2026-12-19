import { lazy, startTransition, Suspense, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Chip } from "../../components/Chip";
import { GlassCard } from "../../components/GlassCard";
import { Skeleton } from "../../components/Skeleton";
import { Switch } from "../../components/Switch";
import { Tabs, type TabItem } from "../../components/Tabs";
import { setDensityMode, useDensityMode } from "../../lib/densityStore";
import styles from "./AnalyticsPage.module.css";
import {
  type AnalyticsTabId,
  toggleAnalyticsAnnotations,
  toggleAnalyticsCi,
  useAnalyticsUi,
} from "./analyticsStore";

const loadLiveTab = () =>
  import("./LiveTelemetryTab").then((m) => ({ default: m.LiveTelemetryTab }));
const loadCacheTab = () =>
  import("./CacheBenchmarksTab").then((m) => ({ default: m.CacheBenchmarksTab }));
const loadRouterTab = () =>
  import("./RouterBenchmarksTab").then((m) => ({ default: m.RouterBenchmarksTab }));
const loadSystemTab = () =>
  import("./SystemThroughputTab").then((m) => ({ default: m.SystemThroughputTab }));

const LiveTelemetryTab = lazy(loadLiveTab);
const CacheBenchmarksTab = lazy(loadCacheTab);
const RouterBenchmarksTab = lazy(loadRouterTab);
const SystemThroughputTab = lazy(loadSystemTab);

const TAB_ORDER: readonly AnalyticsTabId[] = ["live", "cache", "router", "system"];
const TAB_LOADERS: Record<AnalyticsTabId, () => Promise<unknown>> = {
  live: loadLiveTab,
  cache: loadCacheTab,
  router: loadRouterTab,
  system: loadSystemTab,
};

const TAB_ITEMS: TabItem<AnalyticsTabId>[] = [
  { id: "live", label: "Live Telemetry" },
  { id: "cache", label: "Cache Benchmarks" },
  { id: "router", label: "Router Benchmarks" },
  { id: "system", label: "System & Throughput" },
];

function TabFallback() {
  return (
    <div aria-busy="true" className={styles.bentoGrid} role="status">
      <div className={styles.span12}>
        <GlassCard>
          <Skeleton height="12rem" variant="rect" />
        </GlassCard>
      </div>
      <div className={styles.span6}>
        <GlassCard>
          <Skeleton height="16rem" variant="rect" />
        </GlassCard>
      </div>
      <div className={styles.span6}>
        <GlassCard>
          <Skeleton height="16rem" variant="rect" />
        </GlassCard>
      </div>
    </div>
  );
}

/** Multi-tab Oriel gateway analytics workspace with lazy tab splitting, idle prefetch, and shared preferences. */
export function AnalyticsPage() {
  const [params, setParams] = useSearchParams();
  const density = useDensityMode();
  const ui = useAnalyticsUi();
  const [announcement, setAnnouncement] = useState("");

  const rawTab = params.get("tab");
  const activeTab: AnalyticsTabId =
    rawTab === "live" || rawTab === "cache" || rawTab === "router" || rawTab === "system"
      ? rawTab
      : "live";

  // Idle-prefetch the next tab chunk so tab navigation feels instantaneous
  useEffect(() => {
    const idx = TAB_ORDER.indexOf(activeTab);
    const nextTab = TAB_ORDER[(idx + 1) % TAB_ORDER.length];
    const prefetch = () => {
      void TAB_LOADERS[nextTab]();
    };
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof w.requestIdleCallback === "function") {
      const id = w.requestIdleCallback(prefetch, { timeout: 1500 });
      return () => w.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(prefetch, 600);
    return () => window.clearTimeout(timer);
  }, [activeTab]);

  const handleTabChange = (nextTab: AnalyticsTabId) => {
    if (nextTab === activeTab) return;
    startTransition(() => {
      setParams(nextTab === "live" ? {} : { tab: nextTab }, { replace: false });
    });
    const label = TAB_ITEMS.find((t) => t.id === nextTab)?.label ?? nextTab;
    setAnnouncement(`Showing ${label} tab`);
  };

  return (
    <div className={styles.page}>
      <div
        aria-live="polite"
        data-testid="analytics-tab-live-region"
        role="status"
        style={{
          position: "absolute",
          width: "1px",
          height: "1px",
          overflow: "hidden",
          clipPath: "inset(50%)",
          whiteSpace: "nowrap",
        }}
      >
        {announcement}
      </div>

      <div className={styles.pageHeader}>
        <div>
          <h1 className={styles.pageTitle}>Gateway Analytics</h1>
          <p className={styles.pageSubtitle}>
            Provenance-badged live gateway telemetry alongside held-out cache pairs, public QA
            routing, and load benchmarks.
          </p>
        </div>

        <div aria-label="Chart display controls" className={styles.globalControls} role="group">
          <Chip
            selected={density === "compact"}
            onClick={() => setDensityMode(density === "compact" ? "comfortable" : "compact")}
          >
            {density === "compact" ? "Compact" : "Comfortable"}
          </Chip>
          <Switch checked={ui.showCi} label="95% CIs" onCheckedChange={() => toggleAnalyticsCi()} />
          <Switch
            checked={ui.showAnnotations}
            label="Annotations"
            onCheckedChange={() => toggleAnalyticsAnnotations()}
          />
        </div>
      </div>

      <div className={styles.stickyTabBar}>
        <Tabs
          ariaLabel="Analytics sections"
          externalPanelId="analytics-tabpanel"
          items={TAB_ITEMS}
          onChange={handleTabChange}
          value={activeTab}
        />
      </div>

      <div
        aria-label={TAB_ITEMS.find((t) => t.id === activeTab)?.label ?? "Analytics content"}
        id="analytics-tabpanel"
        role="tabpanel"
      >
        <h2
          style={{
            position: "absolute",
            width: "1px",
            height: "1px",
            overflow: "hidden",
            clipPath: "inset(50%)",
            whiteSpace: "nowrap",
          }}
        >
          {TAB_ITEMS.find((t) => t.id === activeTab)?.label ?? "Analytics"}
        </h2>
        <Suspense fallback={<TabFallback />}>
          {activeTab === "live" && <LiveTelemetryTab />}
          {activeTab === "cache" && <CacheBenchmarksTab />}
          {activeTab === "router" && <RouterBenchmarksTab />}
          {activeTab === "system" && <SystemThroughputTab />}
        </Suspense>
      </div>
    </div>
  );
}
