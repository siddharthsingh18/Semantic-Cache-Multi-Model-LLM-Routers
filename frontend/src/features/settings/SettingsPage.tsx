import { type FormEvent, useId, useState } from "react";
import {
  AuthErrorBanner,
  Badge,
  Button,
  EmptyState,
  GlassCard,
  HeadlineReveal,
  Skeleton,
  Toast,
  type ToastAction,
  type ToastTone,
} from "../../components";
import { clearAuthCredentials, setAuthCredentials, useAuthCredentials } from "../../lib/authStore";
import { useHealth } from "../../lib/queries";
import { useStaleFlag } from "../../lib/useConnectionStatus";
import styles from "../RoutePlaceholder.module.css";

interface SettingsToastState {
  title: string;
  description: string;
  tone: ToastTone;
  action?: ToastAction;
}

export function SettingsPage() {
  const creds = useAuthCredentials();
  const health = useHealth();
  const stale = useStaleFlag(health.dataUpdatedAt, Boolean(health.data));

  const [apiKey, setApiKey] = useState(creds.apiKey);
  const [adminToken, setAdminToken] = useState(creds.adminToken);
  const [tenantId, setTenantId] = useState(creds.tenantId);
  const [toast, setToast] = useState<SettingsToastState | null>(null);

  const apiKeyId = useId();
  const adminTokenId = useId();
  const tenantIdId = useId();
  const hasStoredCreds = Boolean(creds.apiKey || creds.adminToken);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const prev = { ...creds };
    setAuthCredentials({ apiKey, adminToken, tenantId });
    setToast({
      title: "Credentials updated in memory",
      description: "Requests will attach the updated headers from memory.",
      tone: "success",
      action: {
        label: "Undo",
        onClick: () => {
          setAuthCredentials(prev);
          setApiKey(prev.apiKey);
          setAdminToken(prev.adminToken);
          setTenantId(prev.tenantId);
          setToast(null);
        },
      },
    });
  };

  const handleClear = () => {
    const prev = { ...creds };
    clearAuthCredentials();
    setApiKey("");
    setAdminToken("");
    setTenantId("");
    setToast(
      prev.apiKey || prev.adminToken || prev.tenantId !== "default"
        ? {
            title: "Credentials cleared",
            description: "Cleared in-memory API key and admin token.",
            tone: "info",
            action: {
              label: "Undo",
              onClick: () => {
                setAuthCredentials(prev);
                setApiKey(prev.apiKey);
                setAdminToken(prev.adminToken);
                setTenantId(prev.tenantId);
                setToast({
                  title: "Credentials restored",
                  description: "Previous in-memory credentials restored.",
                  tone: "success",
                });
              },
            },
          }
        : null,
    );
  };

  return (
    <section aria-labelledby="settings-title" className={styles.stack}>
      <GlassCard className={styles.stack} enterIndex={0}>
        <div className={styles.metaRow}>
          <Badge tone="neutral">Route: /settings</Badge>
          <HeadlineReveal
            className={styles.heading}
            id="settings-title"
            text="Settings & Credentials"
          />
          {stale.isStale && <Badge tone="warning">Stale status</Badge>}
        </div>
        <p className={styles.lead}>
          Credentials are held strictly in memory (never written to <code>localStorage</code>) and
          attached to gateway requests as <code>X-API-Key</code>, <code>X-Admin-Token</code>, or{" "}
          <code>X-Tenant-ID</code>.
        </p>

        {health.isPending && (
          <div aria-busy="true" data-testid="settings-health-skeleton">
            <Skeleton variant="text" width="14rem" />
          </div>
        )}

        {health.isError && (
          <AuthErrorBanner
            error={health.error}
            onRetry={() => {
              void health.refetch();
            }}
            retrying={health.isFetching}
            title="Gateway health check failed"
          />
        )}

        {!hasStoredCreds && (
          <EmptyState
            description="Add an API key or admin token below to run protected actions like Replay 300 or Reset."
            icon="⚙"
            title="No in-memory credentials set"
          />
        )}

        <form className={styles.stack} onSubmit={handleSubmit}>
          <div className={styles.fieldGroup}>
            <label className={styles.label} htmlFor={apiKeyId}>
              API Key (X-API-Key)
            </label>
            <input
              autoComplete="off"
              className={styles.input}
              id={apiKeyId}
              onChange={(e) => {
                setApiKey(e.target.value);
              }}
              placeholder="Optional tenant API key"
              type="password"
              value={apiKey}
            />
          </div>

          <div className={styles.fieldGroup}>
            <label className={styles.label} htmlFor={adminTokenId}>
              Admin Token (X-Admin-Token for /api/replay, /api/reset, /api/admin/purge)
            </label>
            <input
              autoComplete="off"
              className={styles.input}
              id={adminTokenId}
              onChange={(e) => {
                setAdminToken(e.target.value);
              }}
              placeholder="GATEWAY_ADMIN_TOKEN"
              type="password"
              value={adminToken}
            />
          </div>

          <div className={styles.fieldGroup}>
            <label className={styles.label} htmlFor={tenantIdId}>
              Tenant ID (X-Tenant-ID when API key auth is disabled)
            </label>
            <input
              autoComplete="off"
              className={styles.input}
              id={tenantIdId}
              onChange={(e) => {
                setTenantId(e.target.value);
              }}
              placeholder="default"
              type="text"
              value={tenantId}
            />
          </div>

          <div className={styles.metaRow}>
            <Button type="submit" variant="primary">
              Save in memory
            </Button>
            <Button onClick={handleClear} variant="ghost">
              Clear
            </Button>
          </div>
        </form>

        <Toast
          action={toast?.action}
          description={toast?.description}
          onDismiss={() => {
            setToast(null);
          }}
          open={toast !== null}
          title={toast?.title ?? ""}
          tone={toast?.tone ?? "success"}
        />
      </GlassCard>
    </section>
  );
}
