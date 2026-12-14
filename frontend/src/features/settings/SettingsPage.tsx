import { type FormEvent, useId, useState } from "react";
import { Badge, Button, GlassCard, HeadlineReveal, Toast } from "../../components";
import { clearAuthCredentials, setAuthCredentials, useAuthCredentials } from "../../lib/authStore";
import styles from "./SettingsPage.module.css";

export function SettingsPage() {
  const creds = useAuthCredentials();
  const [apiKey, setApiKey] = useState(creds.apiKey);
  const [adminToken, setAdminToken] = useState(creds.adminToken);
  const [tenantId, setTenantId] = useState(creds.tenantId);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const apiKeyId = useId();
  const adminId = useId();
  const tenantIdField = useId();

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    setAuthCredentials({ apiKey, adminToken, tenantId });
    setToastMsg("Credentials saved in memory for this session.");
  };

  const handleClear = () => {
    clearAuthCredentials();
    setApiKey("");
    setAdminToken("");
    setTenantId("default");
    setToastMsg("Credentials cleared from memory.");
  };

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <HeadlineReveal className={styles.title}>Settings</HeadlineReveal>
        <p className={styles.subtitle}>
          API keys and admin tokens stay strictly in memory and are never written to localStorage.
        </p>
      </div>

      <GlassCard className={styles.stack} enterIndex={0} tint="violet">
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "var(--space-3)",
          }}
        >
          <h2 style={{ fontSize: "var(--font-size-xl)" }}>Credentials &amp; Tenant</h2>
          <Badge tone={creds.apiKey || creds.adminToken ? "cache" : "neutral"}>memory only</Badge>
        </div>

        <form className={styles.stack} onSubmit={handleSubmit}>
          <div className={styles.fieldGrid}>
            <div className={styles.field}>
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

            <div className={styles.field}>
              <label className={styles.label} htmlFor={adminId}>
                Admin Token (X-Admin-Token)
              </label>
              <input
                autoComplete="off"
                className={styles.input}
                id={adminId}
                onChange={(e) => {
                  setAdminToken(e.target.value);
                }}
                placeholder="GATEWAY_ADMIN_TOKEN"
                type="password"
                value={adminToken}
              />
            </div>
          </div>

          <div className={styles.field}>
            <label className={styles.label} htmlFor={tenantIdField}>
              Tenant ID (X-Tenant-ID)
            </label>
            <input
              autoComplete="off"
              className={styles.input}
              id={tenantIdField}
              onChange={(e) => {
                setTenantId(e.target.value);
              }}
              placeholder="default"
              type="text"
              value={tenantId}
            />
            <span className={styles.hint}>
              Used when key auth is disabled to separate per-tenant traffic logs and feedback.
            </span>
          </div>

          <div className={styles.actions}>
            <Button type="submit" variant="primary">
              Save
            </Button>
            <Button onClick={handleClear} variant="ghost">
              Clear
            </Button>
          </div>
        </form>
      </GlassCard>

      <Toast
        onDismiss={() => {
          setToastMsg(null);
        }}
        open={toastMsg !== null}
        title={toastMsg ?? ""}
        tone="success"
      />
    </div>
  );
}
