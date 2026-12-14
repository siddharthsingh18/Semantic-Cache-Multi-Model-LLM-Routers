import { useSyncExternalStore } from "react";

export interface AuthCredentials {
  apiKey: string;
  adminToken: string;
  tenantId: string;
  rememberTab: boolean;
}

const SESSION_KEY = "oriel.gateway.tab_auth.v1";

function readSessionStorage(): AuthCredentials {
  const empty: AuthCredentials = {
    apiKey: "",
    adminToken: "",
    tenantId: "default",
    rememberTab: false,
  };
  if (typeof window === "undefined") return empty;
  try {
    const storage = window.sessionStorage;
    if (!storage) return empty;
    const raw = storage.getItem(SESSION_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<AuthCredentials>;
    return {
      apiKey: typeof parsed.apiKey === "string" ? parsed.apiKey : "",
      adminToken: typeof parsed.adminToken === "string" ? parsed.adminToken : "",
      tenantId:
        typeof parsed.tenantId === "string" && parsed.tenantId.trim()
          ? parsed.tenantId.trim()
          : "default",
      rememberTab: true,
    };
  } catch {
    return empty;
  }
}

function syncSessionStorage(creds: AuthCredentials): void {
  if (typeof window === "undefined") return;
  try {
    const storage = window.sessionStorage;
    if (!storage) return;
    if (creds.rememberTab) {
      storage.setItem(
        SESSION_KEY,
        JSON.stringify({
          apiKey: creds.apiKey,
          adminToken: creds.adminToken,
          tenantId: creds.tenantId,
        }),
      );
    } else {
      storage.removeItem(SESSION_KEY);
    }
  } catch {
    // Ignore storage unavailability
  }
}

let currentCredentials: AuthCredentials = readSessionStorage();

const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

function subscribeAuthCredentials(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getAuthCredentials(): AuthCredentials {
  return currentCredentials;
}

export function setAuthCredentials(next: Partial<AuthCredentials>): void {
  currentCredentials = {
    apiKey: next.apiKey ?? currentCredentials.apiKey,
    adminToken: next.adminToken ?? currentCredentials.adminToken,
    tenantId: (next.tenantId ?? currentCredentials.tenantId).trim() || "default",
    rememberTab: next.rememberTab ?? currentCredentials.rememberTab,
  };
  syncSessionStorage(currentCredentials);
  notify();
}

export function clearAuthCredentials(): void {
  currentCredentials = {
    apiKey: "",
    adminToken: "",
    tenantId: "default",
    rememberTab: false,
  };
  syncSessionStorage(currentCredentials);
  notify();
}

export function useAuthCredentials(): AuthCredentials {
  return useSyncExternalStore(subscribeAuthCredentials, getAuthCredentials, getAuthCredentials);
}
