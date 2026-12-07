import { useEffect, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  askGateway,
  fetchExamples,
  fetchHealth,
  fetchLog,
  fetchStats,
  purgeAdminCache,
  replayTraffic,
  resetGateway,
  sendFeedback,
} from "./api";
import { getQueryFailureStreak, recordQueryFailure, recordQuerySuccess } from "./connectionStore";
import type {
  AdminPurgeRequest,
  AskRequest,
  FeedbackRequest,
  ReplayRequest,
  ResetRequest,
} from "./types";
import { useDocumentVisible } from "./useDocumentVisible";

export const queryKeys = {
  health: ["health"] as const,
  stats: ["stats"] as const,
  log: ["log"] as const,
  examples: ["examples"] as const,
};

export interface UseStatsOptions {
  pollMs?: number | false;
}

export function useOnlineStatus(): boolean {
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );

  useEffect(() => {
    const onOnline = () => {
      setOnline(true);
    };
    const onOffline = () => {
      setOnline(false);
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  return online;
}

/**
 * Computes polling delay with exponential backoff on consecutive failures,
 * pausing automatically when the tab is hidden or the browser is offline.
 */
export function getPollingDelayMs({
  baseMs,
  failureCount,
  isVisible,
  isOnline = true,
  maxBackoffMs = 30_000,
}: {
  baseMs: number | false;
  failureCount: number;
  isVisible: boolean;
  isOnline?: boolean;
  maxBackoffMs?: number;
}): number | false {
  if (!isVisible || !isOnline || baseMs === false) {
    return false;
  }
  if (failureCount <= 0) {
    return baseMs;
  }
  const doubled = baseMs * 2 ** Math.min(failureCount, 4);
  return Math.min(maxBackoffMs, doubled);
}

export function useHealth() {
  const qc = useQueryClient();
  const isVisible = useDocumentVisible();
  const isOnline = useOnlineStatus();

  return useQuery({
    queryKey: queryKeys.health,
    queryFn: async ({ signal }) => {
      try {
        const res = await fetchHealth(signal);
        recordQuerySuccess(qc, "health");
        return res;
      } catch (err) {
        if (!(err instanceof DOMException && err.name === "AbortError")) {
          recordQueryFailure(qc, "health");
        }
        throw err;
      }
    },
    placeholderData: keepPreviousData,
    refetchInterval: () =>
      getPollingDelayMs({
        baseMs: 15_000,
        failureCount: getQueryFailureStreak(qc, "health"),
        isVisible,
        isOnline,
        maxBackoffMs: 60_000,
      }),
    refetchIntervalInBackground: false,
  });
}

export function useStats(options: UseStatsOptions = {}) {
  const { pollMs = 2000 } = options;
  const qc = useQueryClient();
  const isVisible = useDocumentVisible();
  const isOnline = useOnlineStatus();

  return useQuery({
    queryKey: queryKeys.stats,
    queryFn: async ({ signal }) => {
      try {
        const res = await fetchStats(signal);
        recordQuerySuccess(qc, "stats");
        return res;
      } catch (err) {
        if (!(err instanceof DOMException && err.name === "AbortError")) {
          recordQueryFailure(qc, "stats");
        }
        throw err;
      }
    },
    placeholderData: keepPreviousData,
    refetchInterval: () =>
      getPollingDelayMs({
        baseMs: pollMs,
        failureCount: getQueryFailureStreak(qc, "stats"),
        isVisible,
        isOnline,
      }),
    refetchIntervalInBackground: false,
  });
}

export function useLog(options: UseStatsOptions = {}) {
  const { pollMs = 2000 } = options;
  const qc = useQueryClient();
  const isVisible = useDocumentVisible();
  const isOnline = useOnlineStatus();

  return useQuery({
    queryKey: queryKeys.log,
    queryFn: async ({ signal }) => {
      try {
        const res = await fetchLog(signal);
        recordQuerySuccess(qc, "log");
        return res;
      } catch (err) {
        if (!(err instanceof DOMException && err.name === "AbortError")) {
          recordQueryFailure(qc, "log");
        }
        throw err;
      }
    },
    placeholderData: keepPreviousData,
    refetchInterval: () =>
      getPollingDelayMs({
        baseMs: pollMs,
        failureCount: getQueryFailureStreak(qc, "log"),
        isVisible,
        isOnline,
      }),
    refetchIntervalInBackground: false,
  });
}

export function useExamples() {
  return useQuery({
    queryKey: queryKeys.examples,
    queryFn: ({ signal }) => fetchExamples(signal),
    staleTime: 60_000,
  });
}

export function useAsk() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: AskRequest) => askGateway(req),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: queryKeys.stats }),
        qc.invalidateQueries({ queryKey: queryKeys.log }),
      ]);
    },
  });
}

export function useReplay() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: ReplayRequest = { n: 300 }) => replayTraffic(req),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: queryKeys.stats }),
        qc.invalidateQueries({ queryKey: queryKeys.log }),
      ]);
    },
  });
}

export function useReset() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: ResetRequest = { guard: true }) => resetGateway(req),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: queryKeys.stats }),
        qc.invalidateQueries({ queryKey: queryKeys.log }),
      ]);
    },
  });
}

export function useFeedback() {
  return useMutation({
    mutationFn: (req: FeedbackRequest) => sendFeedback(req),
  });
}

export function usePurgeCache() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: AdminPurgeRequest) => purgeAdminCache(req),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: queryKeys.stats }),
        qc.invalidateQueries({ queryKey: queryKeys.log }),
      ]);
    },
  });
}
