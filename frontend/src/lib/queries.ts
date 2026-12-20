import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchConfig, fetchHealth, fetchStats, replayTraffic, resetGateway } from "./api";
import { computePollIntervalMs, useConnectionStatus } from "./connectionStore";
import { recordGatewayEvent } from "./gatewayEvents";
import {
  isPopulatedStats,
  type ReplayRequest,
  type ResetRequest,
  type StatsResponse,
} from "./types";
import { useDocumentVisible } from "./useDocumentVisible";

export const queryKeys = {
  health: ["health"] as const,
  config: ["config"] as const,
  benchmarks: ["benchmarks"] as const,
  stats: ["stats"] as const,
  log: ["log"] as const,
  examples: ["examples"] as const,
  review: ["review"] as const,
};

export function useHealth() {
  const visible = useDocumentVisible();
  const conn = useConnectionStatus();
  return useQuery({
    queryKey: queryKeys.health,
    queryFn: ({ signal }) => fetchHealth(signal),
    staleTime: 5_000,
    retry: false,
    refetchInterval: (q) =>
      computePollIntervalMs(
        conn.sseConnected ? 20_000 : 10_000,
        q.state.errorUpdateCount,
        visible,
        conn.online,
      ),
  });
}

export function useStats() {
  const visible = useDocumentVisible();
  const conn = useConnectionStatus();
  return useQuery({
    queryKey: queryKeys.stats,
    queryFn: ({ signal }) => fetchStats(signal),
    staleTime: 1_500,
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

export function useGatewayConfig() {
  return useQuery({
    queryKey: queryKeys.config,
    queryFn: ({ signal }) => fetchConfig(signal),
    staleTime: 60_000,
    retry: false,
  });
}

export function useReplay() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: ReplayRequest = { n: 300 }) => replayTraffic(req),
    onMutate: (req) => {
      const prevStats = qc.getQueryData<StatsResponse>(queryKeys.stats);
      const count = isPopulatedStats(prevStats) ? prevStats.cum_cost.length : 1;
      recordGatewayEvent({
        kind: "replay",
        sampleIndex: Math.max(1, count),
        label: `Replay +${String(req.n ?? 300)} started`,
        detail: `Queued ${String(req.n ?? 300)} benchmark prompts`,
      });
    },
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
    mutationFn: (req: ResetRequest) => resetGateway(req),
    onSuccess: async (_data, req) => {
      if (typeof req.guard === "boolean") {
        recordGatewayEvent({
          kind: "guard",
          sampleIndex: 1,
          label: req.guard ? "Slot guard on" : "Slot guard off",
          detail: `Gateway reset with slot guard ${req.guard ? "enabled" : "disabled"}`,
        });
      } else {
        recordGatewayEvent({
          kind: "reset",
          sampleIndex: 1,
          label: "Gateway reset",
          detail: "Cleared cache and telemetry window",
        });
      }
      await Promise.all([
        qc.invalidateQueries({ queryKey: queryKeys.stats }),
        qc.invalidateQueries({ queryKey: queryKeys.log }),
      ]);
    },
  });
}
