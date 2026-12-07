import type { QueryClient } from "@tanstack/react-query";

export const STALE_AFTER_MS = 10_000;

interface ClientTelemetryState {
  streaks: Map<string, number>;
  listeners: Set<() => void>;
}

const CLIENT_STATES = new WeakMap<QueryClient, ClientTelemetryState>();

function getClientState(qc: QueryClient): ClientTelemetryState {
  let state = CLIENT_STATES.get(qc);
  if (!state) {
    state = {
      streaks: new Map<string, number>(),
      listeners: new Set<() => void>(),
    };
    CLIENT_STATES.set(qc, state);
  }
  return state;
}

function notify(qc: QueryClient): void {
  const state = getClientState(qc);
  for (const listener of state.listeners) {
    listener();
  }
}

export function subscribeConnectionTelemetry(qc: QueryClient, listener: () => void): () => void {
  const state = getClientState(qc);
  state.listeners.add(listener);
  return () => {
    state.listeners.delete(listener);
  };
}

export function recordQuerySuccess(qc: QueryClient, queryKey: string): void {
  const state = getClientState(qc);
  const prev = state.streaks.get(queryKey) ?? 0;
  if (prev !== 0) {
    state.streaks.set(queryKey, 0);
  }
  notify(qc);
}

export function recordQueryFailure(qc: QueryClient, queryKey: string): void {
  const state = getClientState(qc);
  const prev = state.streaks.get(queryKey) ?? 0;
  state.streaks.set(queryKey, prev + 1);
  notify(qc);
}

export function getQueryFailureStreak(qc: QueryClient, queryKey: string): number {
  return getClientState(qc).streaks.get(queryKey) ?? 0;
}

export function getMaxFailureStreak(qc: QueryClient): number {
  let max = 0;
  for (const streak of getClientState(qc).streaks.values()) {
    if (streak > max) {
      max = streak;
    }
  }
  return max;
}
