import { useSyncExternalStore } from "react";

export interface AuthCredentials {
  apiKey: string;
  adminToken: string;
  tenantId: string;
}

let currentCredentials: AuthCredentials = {
  apiKey: "",
  adminToken: "",
  tenantId: "default",
};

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
  };
  notify();
}

export function clearAuthCredentials(): void {
  currentCredentials = {
    apiKey: "",
    adminToken: "",
    tenantId: "default",
  };
  notify();
}

export function useAuthCredentials(): AuthCredentials {
  return useSyncExternalStore(subscribeAuthCredentials, getAuthCredentials, getAuthCredentials);
}
