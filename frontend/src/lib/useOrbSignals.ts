import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DEFAULT_SPRING_PRESETS, stepSpringValue } from "./motionLanguage";
import { motionClock } from "./motionClock";
import {
  extractIncrementalEvents,
  filterAndMergeBurstEvents,
  ORB_EVENT_LABELS,
  type OrbEventType,
  type OrbSignalEvent,
  type OrbSignalsSnapshot,
  type OrbTierShares,
  type StatsCursor,
} from "./orbSignalsCore";
import { useStats } from "./queries";
import { useLog } from "./routeQueries";
import { isPopulatedStats, type GatewayRecord, type StatsResponse } from "./types";

export interface UseOrbSignalsOptions {
  statsOverride?: StatsResponse;
  logsOverride?: readonly GatewayRecord[];
  paused?: boolean;
}

export function useOrbSignals(
  options: UseOrbSignalsOptions = {},
): OrbSignalsSnapshot & { triggerEvent: (type: OrbEventType) => void } {
  const statsQuery = useStats();
  const logQuery = useLog();
  const stats = options.statsOverride ?? statsQuery.data;
  const logs = options.logsOverride ?? logQuery.data;

  const [smoothedRate, setSmoothedRate] = useState(0);
  const [events, setEvents] = useState<readonly OrbSignalEvent[]>([]);
  const [shimmerLoad, setShimmerLoad] = useState(0);
  const [latestLabel, setLatestLabel] = useState("");

  const cursorRef = useRef<StatsCursor | null>(null);
  const burstTsRef = useRef<number[]>([]);
  const nextIdRef = useRef(0);
  const targetRateRef = useRef(0);
  const rateSpringRef = useRef({ value: 0, velocity: 0 });
  const labelTimerRef = useRef<number | null>(null);
  const unsubSpringRef = useRef<(() => void) | null>(null);

  const armSpring = useCallback(() => {
    if (options.paused || unsubSpringRef.current) return;
    unsubSpringRef.current = motionClock.subscribe({
      id: "orb-signals-spring",
      phase: "update",
      priority: 45,
      tick: (dtSec) => {
        const cur = rateSpringRef.current;
        const goal = targetRateRef.current;
        targetRateRef.current = goal * Math.pow(0.5, dtSec / 2.2);
        const next = stepSpringValue(cur, goal, DEFAULT_SPRING_PRESETS.number, dtSec);
        rateSpringRef.current = next;
        const moved = Math.abs(next.value - cur.value) > 0.002 || Math.abs(next.velocity) > 0.005;
        if (moved) {
          setSmoothedRate(
            next.value < 0.01 && targetRateRef.current < 0.01 ? 0 : Math.max(0, next.value),
          );
        }
        const keep = moved || targetRateRef.current > 0.01;
        if (!keep) {
          unsubSpringRef.current = null;
        }
        return keep;
      },
    });
  }, [options.paused]);

  const pushEventTypes = useCallback(
    (types: readonly OrbEventType[]) => {
      if (types.length === 0) return;
      const now = Date.now();
      const res = filterAndMergeBurstEvents(types, burstTsRef.current, now, nextIdRef);
      burstTsRef.current = res.recentTimestamps;
      setShimmerLoad(res.mergedShimmer);
      if (res.emitted.length > 0) {
        setEvents((prev) => [...prev.slice(-16), ...res.emitted]);
      }
      const lastType = types[types.length - 1];
      setLatestLabel(ORB_EVENT_LABELS[lastType]);
      if (typeof window !== "undefined") {
        if (labelTimerRef.current !== null) window.clearTimeout(labelTimerRef.current);
        labelTimerRef.current = window.setTimeout(() => {
          setLatestLabel("");
          labelTimerRef.current = null;
        }, 1500);
      }
      armSpring();
    },
    [armSpring],
  );

  useEffect(() => {
    const now = Date.now();
    const extracted = extractIncrementalEvents(cursorRef.current, stats, logs, now);
    cursorRef.current = extracted.cursor;
    if (extracted.rawRate > 0) {
      targetRateRef.current = extracted.rawRate;
      armSpring();
    } else if (!isPopulatedStats(stats)) {
      targetRateRef.current = 0;
    }
    if (extracted.events.length > 0) {
      pushEventTypes(extracted.events);
    }
  }, [stats, logs, pushEventTypes, armSpring]);

  useEffect(() => {
    if (options.paused && unsubSpringRef.current) {
      unsubSpringRef.current();
      unsubSpringRef.current = null;
    }
    return () => {
      unsubSpringRef.current?.();
      unsubSpringRef.current = null;
    };
  }, [options.paused]);

  useEffect(
    () => () => {
      if (labelTimerRef.current !== null && typeof window !== "undefined") {
        window.clearTimeout(labelTimerRef.current);
      }
    },
    [],
  );

  const tierShares = useMemo<OrbTierShares>(() => {
    if (!isPopulatedStats(stats) || stats.n <= 0) {
      return { cache: 0, small: 0, large: 0 };
    }
    const n = stats.n;
    return {
      cache: (stats.split.cache ?? 0) / n,
      small: (stats.split.small ?? 0) / n,
      large: (stats.split.large ?? 0) / n,
    };
  }, [stats]);

  const hitRate = isPopulatedStats(stats) ? Math.max(0, Math.min(1, stats.hit_rate)) : 0;
  const triggerEvent = useCallback(
    (type: OrbEventType) => {
      pushEventTypes([type]);
    },
    [pushEventTypes],
  );

  return {
    requestRate: smoothedRate,
    tierShares,
    hitRate,
    events,
    shimmerLoad,
    latestLabel,
    triggerEvent,
  };
}
