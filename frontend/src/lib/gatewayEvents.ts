import { useSyncExternalStore } from "react";

export type GatewayEventKind = "replay" | "reset" | "guard" | "error_spike";

export interface GatewayChartEvent {
  id: string;
  ts: number;
  kind: GatewayEventKind;
  sampleIndex: number;
  label: string;
  detail: string;
}

const MAX_EVENTS = 24;
let eventSeq = 0;
let events: GatewayChartEvent[] = [];
const listeners = new Set<() => void>();

function emitChange() {
  for (const listener of listeners) {
    listener();
  }
}

export function recordGatewayEvent(
  event: Omit<GatewayChartEvent, "id" | "ts"> & { ts?: number },
): void {
  const entry: GatewayChartEvent = {
    id: `gw-ev-${String(++eventSeq)}`,
    ts: event.ts ?? Date.now(),
    kind: event.kind,
    sampleIndex: Math.max(1, Math.round(event.sampleIndex)),
    label: event.label,
    detail: event.detail,
  };
  const next = [...events, entry];
  events = next.length > MAX_EVENTS ? next.slice(next.length - MAX_EVENTS) : next;
  emitChange();
}

export function clearGatewayEvents(): void {
  events = [];
  emitChange();
}

export function getGatewayEventsSnapshot(): ReadonlyArray<GatewayChartEvent> {
  return events;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useGatewayEvents(): ReadonlyArray<GatewayChartEvent> {
  return useSyncExternalStore(subscribe, getGatewayEventsSnapshot, getGatewayEventsSnapshot);
}
