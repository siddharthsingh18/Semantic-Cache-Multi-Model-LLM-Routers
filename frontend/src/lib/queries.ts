import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  askGateway,
  fetchExamples,
  fetchHealth,
  fetchLog,
  fetchStats,
  replayTraffic,
  resetGateway,
  sendFeedback,
} from "./api";
import type { AskRequest, FeedbackRequest, ReplayRequest, ResetRequest } from "./types";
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

export function useHealth() {
  return useQuery({
    queryKey: queryKeys.health,
    queryFn: ({ signal }) => fetchHealth(signal),
    refetchInterval: 15_000,
  });
}

export function useStats(options: UseStatsOptions = {}) {
  const { pollMs = 2000 } = options;
  const isVisible = useDocumentVisible();

  return useQuery({
    queryKey: queryKeys.stats,
    queryFn: ({ signal }) => fetchStats(signal),
    placeholderData: keepPreviousData,
    refetchInterval: isVisible && pollMs !== false ? pollMs : false,
    refetchIntervalInBackground: false,
  });
}

export function useLog(options: UseStatsOptions = {}) {
  const { pollMs = 2000 } = options;
  const isVisible = useDocumentVisible();

  return useQuery({
    queryKey: queryKeys.log,
    queryFn: ({ signal }) => fetchLog(signal),
    placeholderData: keepPreviousData,
    refetchInterval: isVisible && pollMs !== false ? pollMs : false,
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
