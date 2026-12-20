import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { computePollIntervalMs, useConnectionStatus } from "./connectionStore";
import { queryKeys } from "./queries";
import {
  askGateway,
  fetchBenchmarks,
  fetchExamples,
  fetchLog,
  purgeAdminCache,
  sendFeedback,
} from "./routeApi";
import type { AdminPurgeRequest, AskRequest, FeedbackRequest } from "./types";
import { useDocumentVisible } from "./useDocumentVisible";

export function useLog(limit?: number) {
  const visible = useDocumentVisible();
  const conn = useConnectionStatus();
  const resolvedLimit = limit && limit > 0 ? Math.min(200, Math.round(limit)) : undefined;
  return useQuery({
    queryKey:
      resolvedLimit && resolvedLimit !== 25 ? [...queryKeys.log, resolvedLimit] : queryKeys.log,
    queryFn: ({ signal }) => fetchLog(signal, resolvedLimit),
    staleTime: 2_500,
    retry: false,
    placeholderData: keepPreviousData,
    refetchInterval: (q) =>
      computePollIntervalMs(
        conn.sseConnected ? 15_000 : 3_000,
        q.state.errorUpdateCount,
        visible,
        conn.online,
      ),
  });
}

export function useExamples() {
  return useQuery({
    queryKey: queryKeys.examples,
    queryFn: ({ signal }) => fetchExamples(signal),
    staleTime: 60_000,
  });
}

export function useBenchmarks() {
  return useQuery({
    queryKey: queryKeys.benchmarks,
    queryFn: ({ signal }) => fetchBenchmarks(signal),
    staleTime: 5 * 60_000,
    retry: false,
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

export function useFeedback() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: FeedbackRequest) => sendFeedback(req),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: queryKeys.log });
    },
  });
}

export function usePurgeCache() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: AdminPurgeRequest) => purgeAdminCache(req),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: queryKeys.stats });
    },
  });
}
