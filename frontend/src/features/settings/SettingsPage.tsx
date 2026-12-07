import { type FormEvent, useId, useState } from "react";
import { Badge, Button, GlassCard, HeadlineReveal, Toast } from "../../components";
import { clearAuthCredentials, setAuthCredentials, useAuthCredentials } from "../../lib/authStore";
import styles from "../RoutePlaceholder.module.css";

export function SettingsPage() {
  const creds = useAuthCredentials();
  const [apiKey, setApiKey] = useState(creds.apiKey);
  const [adminToken, setAdminToken] = useState(creds.adminToken);
  const [tenantId, setTenantId] = useState(creds.tenantId);
  const [savedToast, setSavedToast] = useState(false);

  const apiKeyId = useId();
  const adminTokenId = useId();
  const tenantIdId = useId();

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAuthCredentials({ apiKey, adminToken, tenantId });
    setSavedToast(true);
  };

  const handleClear = () => {
    clearAuthCredentials();
    setApiKey("");
    setAdminToken("");
    setTenantId("");
    setSavedToast(false);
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
        </div>
        <p className={styles.lead}>
          Credentials are held strictly in memory (never written to <code>localStorage</code>) and
          attached to gateway requests as <code>X-API-Key</code>, <code>X-Admin-Token</code>, or{" "}
          <code>X-Tenant-ID</code>.
        </p>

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
          description="Requests will attach the updated headers from memory."
          onDismiss={() => {
            setSavedToast(false);
          }}
          open={savedToast}
          title="Credentials updated in memory"
          tone="success"
        />
      </GlassCard>
    </section>
  );
}
