import { useSyncExternalStore } from "react";

export interface AuthCredentials {
  apiKey: string;
  adminToken: string;
  tenantId: string;
  rememberInTab: boolean;
}

const SESSION_STORAGE_KEY = "gateway.tabAuth.v1";

const DEFAULT_CREDENTIALS: AuthCredentials = {
  apiKey: "",
  adminToken: "",
  tenantId: "",
  rememberInTab: false,
};

function getSafeSessionStorage(): Storage | null {
  try {
    if (typeof window !== "undefined") {
      return window.sessionStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function readFromSessionStorage(): AuthCredentials | null {
  const storage = getSafeSessionStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AuthCredentials>;
    const apiKey = typeof parsed.apiKey === "string" ? parsed.apiKey.trim() : "";
    const adminToken = typeof parsed.adminToken === "string" ? parsed.adminToken.trim() : "";
    const tenantId = typeof parsed.tenantId === "string" ? parsed.tenantId.trim() : "";
    if (!apiKey && !adminToken && !tenantId) {
      return null;
    }
    return {
      apiKey,
      adminToken,
      tenantId,
      rememberInTab: true,
    };
  } catch {
    return null;
  }
}

function syncSessionStorage(next: AuthCredentials): void {
  const storage = getSafeSessionStorage();
  if (!storage) return;
  try {
    if (next.rememberInTab && (next.apiKey || next.adminToken || next.tenantId)) {
      storage.setItem(
        SESSION_STORAGE_KEY,
        JSON.stringify({
          apiKey: next.apiKey,
          adminToken: next.adminToken,
          tenantId: next.tenantId,
        }),
      );
    } else {
      storage.removeItem(SESSION_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota or security restrictions cleanly.
  }
}

let credentials: AuthCredentials = readFromSessionStorage() ?? { ...DEFAULT_CREDENTIALS };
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
    rememberInTab:
      next.rememberInTab !== undefined ? next.rememberInTab : credentials.rememberInTab,
  };
  syncSessionStorage(credentials);
  emit();
}

export function clearAuthCredentials(): void {
  credentials = { ...DEFAULT_CREDENTIALS };
  const storage = getSafeSessionStorage();
  try {
    storage?.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage access errors cleanly.
  }
  emit();
}

export function reloadAuthCredentialsFromSession(): void {
  credentials = readFromSessionStorage() ?? { ...DEFAULT_CREDENTIALS };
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
