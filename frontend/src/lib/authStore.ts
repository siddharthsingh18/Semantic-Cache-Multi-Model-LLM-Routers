import { useSyncExternalStore } from "react";

export interface AuthCredentials {
  apiKey: string;
  adminToken: string;
  tenantId: string;
}

const DEFAULT_CREDENTIALS: AuthCredentials = {
  apiKey: "",
  adminToken: "",
  tenantId: "",
};

let credentials: AuthCredentials = { ...DEFAULT_CREDENTIALS };
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

export function getAuthCredentials(): AuthCredentials {
  return credentials;
}

export function setAuthCredentials(next: Partial<AuthCredentials>): void {
  credentials = {
    apiKey: next.apiKey !== undefined ? next.apiKey.trim() : credentials.apiKey,
    adminToken: next.adminToken !== undefined ? next.adminToken.trim() : credentials.adminToken,
    tenantId: next.tenantId !== undefined ? next.tenantId.trim() : credentials.tenantId,
  };
  emit();
}

export function clearAuthCredentials(): void {
  credentials = { ...DEFAULT_CREDENTIALS };
  emit();
}

export function subscribeAuthCredentials(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useAuthCredentials(): AuthCredentials {
  return useSyncExternalStore(subscribeAuthCredentials, getAuthCredentials, getAuthCredentials);
}
