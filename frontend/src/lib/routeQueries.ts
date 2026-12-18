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

export function useLog() {
  const visible = useDocumentVisible();
  const conn = useConnectionStatus();
  return useQuery({
    queryKey: queryKeys.log,
    queryFn: ({ signal }) => fetchLog(signal),
    staleTime: 3_500,
    retry: false,
    placeholderData: keepPreviousData,
    refetchInterval: (q) =>
      computePollIntervalMs(4_000, q.state.errorUpdateCount, visible, conn.online),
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
