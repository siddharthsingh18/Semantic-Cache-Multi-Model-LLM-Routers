import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getMaxFailureStreak,
  STALE_AFTER_MS,
  subscribeConnectionTelemetry,
} from "./connectionStore";
import { queryKeys, useOnlineStatus } from "./queries";

export type ConnectionStatus = "live" | "reconnecting" | "offline";

export interface ConnectionStatusInfo {
  status: ConnectionStatus;
  lastGoodAt: number | null;
  telemetryLastGoodAt: number | null;
  isStale: boolean;
  staleSeconds: number;
  consecutiveFailures: number;
}

/**
 * Tracks whether a timestamp `updatedAt` has aged past `staleAfterMs` (default 10 s),
 * waking up once right at the 10 s threshold instead of polling on a fast timer.
 */
export function useStaleFlag(
  updatedAt: number,
  hasData: boolean,
  staleAfterMs = STALE_AFTER_MS,
): { isStale: boolean; staleSeconds: number } {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!hasData || updatedAt <= 0) return;

    const currentNow = Date.now();
    setNow(currentNow);
    const remaining = updatedAt + staleAfterMs - currentNow;

    if (remaining > 0) {
      const timer = window.setTimeout(() => {
        setNow(Date.now());
      }, remaining + 20);
      return () => {
        window.clearTimeout(timer);
      };
    }

    const tick = window.setInterval(() => {
      setNow(Date.now());
    }, 5_000);
    return () => {
      window.clearInterval(tick);
    };
  }, [updatedAt, hasData, staleAfterMs]);

  if (!hasData || updatedAt <= 0) {
    return { isStale: false, staleSeconds: 0 };
  }

  const ageMs = Math.max(0, now - updatedAt);
  return {
    isStale: ageMs >= staleAfterMs,
    staleSeconds: Math.floor(ageMs / 1000),
  };
}

/**
 * Derives global gateway connection state (`live`, `reconnecting`, `offline`)
 * and 10 s staleness across the active QueryClient cache and browser online state.
 */
export function useConnectionStatus(): ConnectionStatusInfo {
  const qc = useQueryClient();
  const isOnline = useOnlineStatus();
  const [, setRevision] = useState(0);

  useEffect(() => {
    const bump = () => {
      setRevision((n) => n + 1);
    };
    const unsubCache = qc.getQueryCache().subscribe((event) => {
      if (
        event.type === "updated" &&
        (event.action.type === "success" ||
          event.action.type === "error" ||
          event.action.type === "invalidate")
      ) {
        bump();
      }
    });
    const unsubTelemetry = subscribeConnectionTelemetry(qc, bump);
    return () => {
      unsubCache();
      unsubTelemetry();
    };
  }, [qc]);

  const cache = qc.getQueryCache();
  const healthQuery = cache.find({ queryKey: queryKeys.health });
  const statsQuery = cache.find({ queryKey: queryKeys.stats });
  const logQuery = cache.find({ queryKey: queryKeys.log });

  const healthAt = healthQuery?.state.data !== undefined ? healthQuery.state.dataUpdatedAt : 0;
  const statsActive = (statsQuery?.getObserversCount() ?? 0) > 0;
  const logActive = (logQuery?.getObserversCount() ?? 0) > 0;
  const statsAt = statsQuery?.state.data !== undefined ? statsQuery.state.dataUpdatedAt : 0;
  const logAt = logQuery?.state.data !== undefined ? logQuery.state.dataUpdatedAt : 0;

  const lastGoodCandidate = Math.max(healthAt, statsAt, logAt);
  const lastGoodAt = lastGoodCandidate > 0 ? lastGoodCandidate : null;

  const activeTelemetryCandidate = Math.max(statsActive ? statsAt : 0, logActive ? logAt : 0);
  const telemetryLastGoodAt = activeTelemetryCandidate > 0 ? activeTelemetryCandidate : null;

  const maxStreak = getMaxFailureStreak(qc);
  const hasAnyErrorQuery =
    healthQuery?.state.status === "error" ||
    statsQuery?.state.status === "error" ||
    logQuery?.state.status === "error";

  const effectiveFailures = maxStreak > 0 ? maxStreak : hasAnyErrorQuery ? 1 : 0;

  let status: ConnectionStatus;
  if (!isOnline || effectiveFailures >= 3) {
    status = "offline";
  } else if (effectiveFailures > 0 || lastGoodAt === null) {
    status = "reconnecting";
  } else {
    status = "live";
  }

  // Mark data stale after 10s when cached telemetry is older than 10s OR connection is degraded > 10s
  const staleAnchor = telemetryLastGoodAt ?? (status !== "live" ? lastGoodAt : null);
  const stale = useStaleFlag(staleAnchor ?? 0, staleAnchor !== null, STALE_AFTER_MS);

  return {
    status,
    lastGoodAt,
    telemetryLastGoodAt,
    isStale: stale.isStale,
    staleSeconds: stale.staleSeconds,
    consecutiveFailures: effectiveFailures,
  };
}
