import { useEffect, useState, useSyncExternalStore } from "react";
import { useDocumentVisible } from "./useDocumentVisible";

export type ConnectionStatus = "live" | "reconnecting" | "offline";

export const STALE_AFTER_MS = 10_000;

export interface ConnectionSnapshot {
  online: boolean;
  sseConnected: boolean;
  consecutiveFailures: number;
  lastSuccessAt: number | null;
  lastError: string | null;
}

let state: ConnectionSnapshot = {
  online: typeof navigator === "undefined" ? true : navigator.onLine,
  sseConnected: false,
  consecutiveFailures: 0,
  lastSuccessAt: null,
  lastError: null,
};

const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getConnectionSnapshot(): ConnectionSnapshot {
  return state;
}

export function resetConnectionState(): void {
  state = {
    online: typeof navigator === "undefined" ? true : navigator.onLine,
    sseConnected: false,
    consecutiveFailures: 0,
    lastSuccessAt: null,
    lastError: null,
  };
  emit();
}

export function setSseConnected(sseConnected: boolean): void {
  if (state.sseConnected === sseConnected) return;
  state = {
    ...state,
    sseConnected,
  };
  emit();
}

export function markConnectionSuccess(at: number = Date.now()): void {
  state = {
    ...state,
    online: typeof navigator === "undefined" ? true : navigator.onLine,
    consecutiveFailures: 0,
    lastSuccessAt: at,
    lastError: null,
  };
  emit();
}

export function markConnectionFailure(message: string): void {
  state = {
    ...state,
    consecutiveFailures: state.consecutiveFailures + 1,
    lastError: message,
  };
  emit();
}

export function setBrowserOnline(online: boolean): void {
  if (state.online === online) return;
  state = {
    ...state,
    online,
  };
  emit();
}

export function computePollIntervalMs(
  baseMs: number,
  failures: number,
  visible: boolean,
  online: boolean,
  maxMs = 30_000,
): number | false {
  if (!visible || !online) return false;
  if (failures <= 0) return baseMs;
  return Math.min(maxMs, baseMs * 2 ** Math.min(failures, 4));
}

export function isDataStale(
  lastSuccessAt: number | null,
  now: number = Date.now(),
  thresholdMs = STALE_AFTER_MS,
): boolean {
  return lastSuccessAt !== null && now - lastSuccessAt >= thresholdMs;
}

export function deriveConnectionStatus(snap: ConnectionSnapshot): ConnectionStatus {
  if (!snap.online || snap.consecutiveFailures >= 3) {
    return "offline";
  }
  if (snap.consecutiveFailures >= 1 || snap.lastSuccessAt === null) {
    return "reconnecting";
  }
  return "live";
}

export interface ConnectionStatusView extends ConnectionSnapshot {
  status: ConnectionStatus;
  isStale: boolean;
  staleSeconds: number;
}

export function useConnectionStatus(): ConnectionStatusView {
  const snap = useSyncExternalStore(subscribe, getConnectionSnapshot, getConnectionSnapshot);
  const visible = useDocumentVisible();
  const [now, setNow] = useState<number>(() => Date.now());

  useEffect(() => {
    const handleOnline = () => {
      setBrowserOnline(true);
      setNow(Date.now());
    };
    const handleOffline = () => {
      setBrowserOnline(false);
    };
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  useEffect(() => {
    setNow(Date.now());
    if (!visible || snap.lastSuccessAt === null) return;
    const id = window.setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      window.clearInterval(id);
    };
  }, [visible, snap.lastSuccessAt]);

  const ageMs = snap.lastSuccessAt !== null ? Math.max(0, now - snap.lastSuccessAt) : 0;
  const isStale = isDataStale(snap.lastSuccessAt, now);

  return {
    ...snap,
    status: deriveConnectionStatus(snap),
    isStale,
    staleSeconds: Math.floor(ageMs / 1000),
  };
}
