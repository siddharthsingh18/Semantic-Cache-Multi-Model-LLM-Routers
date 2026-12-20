import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import {
  Badge,
  Button,
  Checkbox,
  ChipGroup,
  ConfirmDialog,
  GlassCard,
  HeadlineReveal,
  Slider,
  Switch,
  Toast,
} from "../../components";
import { GatewayApiError } from "../../lib/api";
import { clearAuthCredentials, setAuthCredentials, useAuthCredentials } from "../../lib/authStore";
import { type DensityMode, setDensityMode, useDensityMode } from "../../lib/densityStore";
import { setHapticsEnabled, useHapticsEnabled } from "../../lib/haptics";
import { playUiSound, setSoundFxEnabled, useSoundFxEnabled } from "../../lib/soundFx";
import {
  type AppearanceMode,
  type MoodPin,
  setMoodPreferences,
  THEME_LABELS,
  useActiveMoodTheme,
  useMoodPreferences,
} from "../../lib/moodStore";
import {
  getMotionOverride,
  type MotionMode,
  setMotionOverride,
  useMotionMode,
} from "../../lib/motionStore";
import { useGatewayConfig, useReplay, useReset, useStats } from "../../lib/queries";
import { usePurgeCache } from "../../lib/routeQueries";
import { isPopulatedStats } from "../../lib/types";
import styles from "./SettingsPage.module.css";

type PendingAdminAction =
  | { kind: "replay" }
  | { kind: "reset"; guard: boolean }
  | { kind: "guard"; nextGuard: boolean }
  | { kind: "purge"; entryId?: string; namespace?: string };

function formatAdminError(error: unknown): string {
  if (error instanceof GatewayApiError) {
    if (error.status === 401) {
      return `401 Unauthorized: ${error.message}. Enter your X-Admin-Token in Credentials above.`;
    }
    if (error.status === 403) {
      return `403 Forbidden: ${error.message}. Verify your X-Admin-Token matches GATEWAY_ADMIN_TOKEN.`;
    }
    return `HTTP ${String(error.status)}: ${error.message}`;
  }
  return error instanceof Error ? error.message : "Admin action failed.";
}

export function SettingsPage() {
  const creds = useAuthCredentials();
  const hapticsOn = useHapticsEnabled();
  const soundsOn = useSoundFxEnabled();
  const moodPrefs = useMoodPreferences();
  const activeTheme = useActiveMoodTheme();
  const motionMode = useMotionMode();
  const densityMode = useDensityMode();
  const motionOverride = getMotionOverride();
  const stats = useStats();
  const config = useGatewayConfig();
  const replay = useReplay();
  const reset = useReset();
  const purge = usePurgeCache();

  const [apiKey, setApiKey] = useState(creds.apiKey);
  const [adminToken, setAdminToken] = useState(creds.adminToken);
  const [tenantId, setTenantId] = useState(creds.tenantId);
  const [tenantInvalid, setTenantInvalid] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const saveTimerRef = useRef<number | null>(null);
  const [rememberTab, setRememberTab] = useState(creds.rememberTab);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    };
  }, []);

  const [purgeEntryId, setPurgeEntryId] = useState("");
  const [purgeNamespace, setPurgeNamespace] = useState("");
  const [shadowPreviewReqPerDay, setShadowPreviewReqPerDay] = useState(5_000);
  const shadowPreviewId = useId();

  const [pendingAction, setPendingAction] = useState<PendingAdminAction | null>(null);
  const [confirmTriggerEl, setConfirmTriggerEl] = useState<HTMLElement | null>(null);
  const [adminError, setAdminError] = useState<string | null>(null);
  const [toast, setToast] = useState<{
    title: string;
    description?: string;
    tone?: "info" | "success" | "warning";
  } | null>(null);

  const apiKeyId = useId();
  const adminId = useId();
  const tenantIdField = useId();
  const thresholdId = useId();
  const entryIdField = useId();
  const namespaceField = useId();

  const populated = isPopulatedStats(stats.data) ? stats.data : null;
  const isSimulatedMode =
    populated !== null && !populated.baseline_cost_estimated && populated.accuracy !== null;
  const guardExposed = populated !== null && populated.guard !== null;
  const guardEnabled = populated?.guard ?? true;

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!tenantId.trim()) {
      setTenantInvalid(false);
      window.requestAnimationFrame(() => {
        setTenantInvalid(true);
      });
      return;
    }
    setTenantInvalid(false);
    setAuthCredentials({ apiKey, adminToken, tenantId, rememberTab });
    setSaveSuccess(true);
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      setSaveSuccess(false);
      saveTimerRef.current = null;
    }, 1500);
    playUiSound("success");
    setToast({
      title: rememberTab
        ? "Credentials stored for this tab (sessionStorage)"
        : "Credentials updated in memory",
      description: "Never written to localStorage.",
      tone: "success",
    });
  };

  const handleClear = () => {
    clearAuthCredentials();
    setApiKey("");
    setAdminToken("");
    setTenantId("default");
    setRememberTab(false);
    setToast({ title: "Credentials cleared from memory and tab storage", tone: "info" });
  };

  const openConfirmation = (action: PendingAdminAction, triggerEl: HTMLElement | null) => {
    setAdminError(null);
    setConfirmTriggerEl(triggerEl);
    setPendingAction(action);
  };

  const handleConfirmAdmin = () => {
    if (!pendingAction) return;
    setAdminError(null);

    if (pendingAction.kind === "replay") {
      replay.mutate(
        { n: 300 },
        {
          onSuccess: (res) => {
            setPendingAction(null);
            setToast({
              title: "Replay complete",
              description: `Processed ${String(res.n)} simulated requests.`,
              tone: "success",
            });
          },
          onError: (err) => {
            setPendingAction(null);
            setAdminError(formatAdminError(err));
          },
        },
      );
      return;
    }

    if (pendingAction.kind === "reset") {
      reset.mutate(
        { guard: pendingAction.guard },
        {
          onSuccess: () => {
            setPendingAction(null);
            setToast({
              title: "Gateway reset",
              description: "Cache entries and request history cleared.",
              tone: "info",
            });
          },
          onError: (err) => {
            setPendingAction(null);
            setAdminError(formatAdminError(err));
          },
        },
      );
      return;
    }

    if (pendingAction.kind === "guard") {
      const nextGuard = pendingAction.nextGuard;
      reset.mutate(
        { guard: nextGuard },
        {
          onSuccess: () => {
            setPendingAction(null);
            setToast({
              title: nextGuard ? "Slot guard enabled" : "Slot guard disabled",
              description: "Gateway reset with updated slot guard state.",
              tone: nextGuard ? "success" : "warning",
            });
          },
          onError: (err) => {
            setPendingAction(null);
            setAdminError(formatAdminError(err));
          },
        },
      );
      return;
    }

    if (pendingAction.kind === "purge") {
      purge.mutate(
        {
          entry_id: pendingAction.entryId,
          namespace: pendingAction.namespace,
        },
        {
          onSuccess: (res) => {
            setPendingAction(null);
            setPurgeEntryId("");
            setPurgeNamespace("");
            setToast({
              title: "Cache purge complete",
              description: `Removed ${String(res.deleted_entries)} cache entries.`,
              tone: "info",
            });
          },
          onError: (err) => {
            setPendingAction(null);
            setAdminError(formatAdminError(err));
          },
        },
      );
    }
  };

  const dialogCopy = (() => {
    if (!pendingAction) return { title: "", description: "", confirmLabel: "Confirm" };
    switch (pendingAction.kind) {
      case "replay":
        return {
          title: "Confirm benchmark replay",
          description:
            "Replays 300 evaluation prompts across semantic cache and router tiers to inspect baseline savings. Requires X-Admin-Token.",
          confirmLabel: "Run replay",
        };
      case "reset":
        return {
          title: "Confirm gateway reset",
          description:
            "Clears all in-memory request logs and semantic cache entries on this instance and cannot be undone. Requires X-Admin-Token.",
          confirmLabel: "Reset gateway",
        };
      case "guard":
        return {
          title: pendingAction.nextGuard ? "Enable slot guard?" : "Disable slot guard?",
          description:
            "Updating the slot guard clears active telemetry metrics and cached responses on this instance. Requires an admin token.",
          confirmLabel: pendingAction.nextGuard ? "Enable guard" : "Disable guard",
        };
      case "purge":
        return {
          title: "Confirm cache purge",
          description: `Delete matching entries (${pendingAction.entryId ? `entry ${pendingAction.entryId}` : ""}${pendingAction.entryId && pendingAction.namespace ? ", " : ""}${pendingAction.namespace ? `namespace ${pendingAction.namespace}` : ""}) from the semantic cache. Requires X-Admin-Token.`,
          confirmLabel: "Purge entries",
        };
    }
  })();

  const actionBusy = replay.isPending || reset.isPending || purge.isPending;

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <HeadlineReveal className={styles.title}>Gateway Settings</HeadlineReveal>
        <p className={styles.subtitle}>
          Manage in-memory session credentials, runtime mode notices, and confirmed cache/router
          controls.
        </p>
      </div>

      <div className={styles.settingsGrid}>
        {populated ? (
          isSimulatedMode ? (
            <GlassCard
              className={`${styles.bannerCard} ${styles.spanWide}`}
              data-testid="mode-banner-simulated"
              role="status"
              tint="violet"
            >
              <div className={styles.bannerHeader}>
                <h2 className={styles.bannerTitle}>Simulated mode</h2>
                <Badge tone="warning">Simulated</Badge>
              </div>
              <p className={styles.bannerText}>
                Simulated models: accuracy figures are not from real LLMs.
              </p>
            </GlassCard>
          ) : (
            <GlassCard
              className={`${styles.bannerCard} ${styles.spanWide}`}
              data-testid="mode-banner-live"
              role="status"
              tint="teal"
            >
              <div className={styles.bannerHeader}>
                <h2 className={styles.bannerTitle}>Live provider mode</h2>
                <Badge tone="cache">Live</Badge>
              </div>
              <p className={styles.bannerText}>
                Baseline cost is an estimate calculated against the configured always-large model.
              </p>
            </GlassCard>
          )
        ) : (
          <GlassCard
            className={`${styles.bannerCard} ${styles.spanWide}`}
            data-testid="mode-banner-idle"
            role="status"
            tint="indigo"
          >
            <div className={styles.bannerHeader}>
              <h2 className={styles.bannerTitle}>Gateway mode standby</h2>
              <Badge tone="neutral">No traffic</Badge>
            </div>
            <p className={styles.bannerText}>
              Send a prompt or run Replay to display simulated vs. live telemetry notices.
            </p>
          </GlassCard>
        )}

        <div className={styles.colPrimary}>
          <GlassCard className={styles.stack} tint="violet">
            <div className={styles.cardHead}>
              <h2 className={styles.sectionTitle}>Credentials &amp; Tenant</h2>
              <Badge
                tone={
                  rememberTab ? "small" : creds.apiKey || creds.adminToken ? "cache" : "neutral"
                }
              >
                {rememberTab ? "tab sessionStorage" : "memory only"}
              </Badge>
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
                  aria-invalid={tenantInvalid ? "true" : undefined}
                  autoComplete="off"
                  className={styles.input}
                  data-invalid={tenantInvalid ? "true" : undefined}
                  id={tenantIdField}
                  onAnimationEnd={() => {
                    setTenantInvalid(false);
                  }}
                  onChange={(e) => {
                    setTenantInvalid(false);
                    setTenantId(e.target.value);
                  }}
                  placeholder="default"
                  type="text"
                  value={tenantId}
                />
                <span className={styles.hint}>
                  Used when key auth is disabled to isolate tenant logs, cache namespace, and
                  feedback.
                </span>
              </div>

              <div className={styles.field}>
                <Switch
                  checked={rememberTab}
                  label="Remember for this tab"
                  onCheckedChange={(nextChecked) => {
                    setRememberTab(nextChecked);
                    setAuthCredentials({ apiKey, adminToken, tenantId, rememberTab: nextChecked });
                  }}
                />
                <span className={styles.hint}>
                  Persists to sessionStorage for reloads in this browser tab only; never touches
                  localStorage.
                </span>
              </div>

              <div className={styles.actions}>
                <Button success={saveSuccess} type="submit" variant="primary">
                  {saveSuccess ? "Saved" : "Save"}
                </Button>
                <Button onClick={handleClear} variant="ghost">
                  Clear
                </Button>
              </div>
            </form>
          </GlassCard>

          <GlassCard className={styles.stack} tint="indigo">
            <div className={styles.cardHead}>
              <h2 className={styles.sectionTitle}>Admin Controls</h2>
              <Badge tone="warning">Confirmation required</Badge>
            </div>

            {adminError !== null && (
              <div className={styles.adminAlert} data-testid="admin-error-alert" role="alert">
                {adminError}
              </div>
            )}

            <div className={styles.actions}>
              <Button
                disabled={actionBusy}
                onClick={(e) => {
                  openConfirmation({ kind: "replay" }, e.currentTarget);
                }}
                variant="ghost"
              >
                Replay 300
              </Button>
              <Button
                disabled={actionBusy}
                onClick={(e) => {
                  openConfirmation({ kind: "reset", guard: guardEnabled }, e.currentTarget);
                }}
                variant="ghost"
              >
                Reset gateway
              </Button>
            </div>

            <div className={styles.divider} />

            <div className={styles.fieldGrid}>
              <div className={styles.field}>
                <label className={styles.label} htmlFor={entryIdField}>
                  Cache Entry ID (optional)
                </label>
                <input
                  autoComplete="off"
                  className={styles.input}
                  id={entryIdField}
                  onChange={(e) => {
                    setPurgeEntryId(e.target.value);
                  }}
                  placeholder="entry-..."
                  type="text"
                  value={purgeEntryId}
                />
              </div>

              <div className={styles.field}>
                <label className={styles.label} htmlFor={namespaceField}>
                  Cache Namespace (optional)
                </label>
                <input
                  autoComplete="off"
                  className={styles.input}
                  id={namespaceField}
                  onChange={(e) => {
                    setPurgeNamespace(e.target.value);
                  }}
                  placeholder="32-char namespace hex"
                  type="text"
                  value={purgeNamespace}
                />
              </div>
            </div>

            <div className={styles.actions}>
              <Button
                disabled={actionBusy || (!purgeEntryId.trim() && !purgeNamespace.trim())}
                onClick={(e) => {
                  openConfirmation(
                    {
                      kind: "purge",
                      entryId: purgeEntryId.trim() || undefined,
                      namespace: purgeNamespace.trim() || undefined,
                    },
                    e.currentTarget,
                  );
                }}
                variant="ghost"
              >
                Purge cache
              </Button>
            </div>
          </GlassCard>
        </div>

        <div className={styles.colSecondary}>
          <GlassCard className={styles.stack} tint="violet">
            <div className={styles.cardHead}>
              <h2 className={styles.sectionTitle}>Theme &amp; Mood</h2>
              <Badge
                tone={
                  activeTheme === "alert"
                    ? "warning"
                    : activeTheme === "hit-streak"
                      ? "cache"
                      : "small"
                }
              >
                {THEME_LABELS[activeTheme]}
              </Badge>
            </div>

            <div className={styles.field}>
              <span className={styles.label}>Appearance mode</span>
              <ChipGroup<AppearanceMode>
                ariaLabel="Appearance mode"
                onChange={(appearance) => {
                  setMoodPreferences({ appearance });
                }}
                options={[
                  { value: "auto-mood", label: "Live mood" },
                  { value: "system", label: "System" },
                  { value: "time-of-day", label: "Time of day" },
                  { value: "dark", label: "Dark" },
                  { value: "light", label: "Dawn light" },
                ]}
                value={moodPrefs.appearance}
              />
            </div>

            <div className={styles.field}>
              <span className={styles.label}>Pinned mood theme</span>
              <ChipGroup<MoodPin>
                ariaLabel="Pinned mood theme"
                onChange={(mood) => {
                  setMoodPreferences({ mood });
                }}
                options={[
                  { value: "auto", label: "Auto" },
                  { value: "calm", label: "Calm" },
                  { value: "hit-streak", label: "Hit streak" },
                  { value: "alert", label: "Alert" },
                  { value: "dawn", label: "Dawn" },
                ]}
                value={moodPrefs.mood}
              />
              <span className={styles.hint}>
                Transitions surfaces, backdrop hues, and chart accents smoothly over 700 ms.
              </span>
            </div>

            <div className={styles.divider} />

            <div className={styles.field}>
              <div className={styles.cardHead}>
                <span className={styles.label}>Effects &amp; Motion</span>
                <Badge tone="neutral">
                  {motionOverride ? `Override: ${motionMode}` : `OS: ${motionMode}`}
                </Badge>
              </div>
              <ChipGroup<MotionMode>
                ariaLabel="Motion preference"
                onChange={(mode) => {
                  setMotionOverride(mode);
                }}
                options={[
                  { value: "full", label: "Full" },
                  { value: "reduced", label: "Reduced" },
                  { value: "off", label: "Off" },
                ]}
                value={motionMode}
              />
              <span className={styles.hint} data-testid="motion-mode-hint">
                Overrides the system reduced-motion setting across CSS transitions and charts.
              </span>
            </div>

            <div className={styles.divider} />

            <div className={styles.field}>
              <div className={styles.cardHead}>
                <span className={styles.label}>Interface density</span>
                <Badge tone="neutral">
                  {densityMode === "compact" ? "Compact" : "Comfortable"}
                </Badge>
              </div>
              <ChipGroup<DensityMode>
                ariaLabel="Interface density"
                onChange={(nextDensity) => {
                  setDensityMode(nextDensity);
                }}
                options={[
                  { value: "comfortable", label: "Comfortable" },
                  { value: "compact", label: "Compact" },
                ]}
                value={densityMode}
              />
              <span className={styles.hint} data-testid="density-mode-hint">
                Adjusts global spacing tokens across cards, tables, and controls while keeping 44 px
                touch targets.
              </span>
            </div>
          </GlassCard>

          <GlassCard className={styles.stack} tint="teal">
            <div className={styles.cardHead}>
              <h2 className={styles.sectionTitle}>Routing &amp; Cache Policy</h2>
              <Badge tone={guardExposed ? (guardEnabled ? "cache" : "warning") : "neutral"}>
                {guardExposed ? (guardEnabled ? "Guard on" : "Guard off") : "Read-only"}
              </Badge>
            </div>

            <div className={styles.field}>
              <Switch
                checked={guardEnabled}
                disabled={!guardExposed || actionBusy}
                label="Slot guard protection"
                onCheckedChange={(nextGuard) => {
                  openConfirmation(
                    { kind: "guard", nextGuard },
                    document.activeElement as HTMLElement | null,
                  );
                }}
              />
              <span className={styles.hint}>
                {guardExposed
                  ? "Toggling applies immediately and clears cached telemetry metrics."
                  : "Unavailable until gateway telemetry reports an active guard state."}
              </span>
            </div>

            <div className={styles.divider} />

            <div className={styles.field}>
              <div className={styles.fieldHead}>
                <span className={styles.label}>Default routing policy</span>
                <Badge tone={config.data?.policy === "router" ? "warning" : "neutral"}>
                  {config.data?.policy === "router"
                    ? "router (experimental)"
                    : `${config.data?.policy ?? "large"} (pinned)`}
                </Badge>
              </div>
              <span className={styles.hint} data-testid="routing-policy-status">
                Learned routing and cascade verification are archived in experimental/ after failing
                held-out random-baseline gates; default cache misses route to{" "}
                {config.data?.policy ?? "large"}.
              </span>
            </div>

            <div className={styles.divider} />

            <div className={styles.field}>
              <div className={styles.fieldHead}>
                <label className={styles.label} htmlFor={thresholdId}>
                  Similarity threshold (server-configured)
                </label>
                <Badge tone="neutral">{(config.data?.cache_threshold ?? 0.8).toFixed(2)}</Badge>
              </div>
              <Slider
                descriptionId={`${thresholdId}-note`}
                disabled
                id={thresholdId}
                label="Similarity threshold (server-configured)"
                max={1}
                min={0.5}
                step={0.01}
                value={config.data?.cache_threshold ?? 0.8}
              />
              <span
                className={styles.hint}
                data-testid="threshold-disabled-reason"
                id={`${thresholdId}-note`}
              >
                Configured statically in config.json; read-only over HTTP.
              </span>
            </div>

            <div className={styles.divider} />

            <div className={styles.field}>
              <Switch
                checked={hapticsOn}
                label="Haptic feedback (mobile)"
                onCheckedChange={setHapticsEnabled}
              />
              <span className={styles.hint}>
                Triggers a subtle 10 ms vibration pulse via navigator.vibrate on key actions.
              </span>
            </div>

            <div className={styles.field}>
              <Checkbox
                checked={soundsOn}
                label="Quiet UI sounds (after interaction)"
                onCheckedChange={(next) => {
                  setSoundFxEnabled(next);
                  if (next) playUiSound("toggle", true);
                }}
              />
              <span className={styles.hint}>
                Soft Web Audio cues on confirmation and toggle actions; off by default.
              </span>
            </div>
          </GlassCard>

          <GlassCard className={styles.stack} data-testid="shadow-eval-card" tint="indigo">
            <div className={styles.cardHead}>
              <h2 className={styles.sectionTitle}>Shadow Evaluation</h2>
              <Badge tone={config.data?.shadow_eval?.enabled ? "cache" : "neutral"}>
                {config.data?.shadow_eval?.enabled ? "Shadow active" : "Disabled (default)"}
              </Badge>
            </div>

            <span className={styles.hint}>
              Samples {((config.data?.shadow_eval?.sample_rate ?? 0.02) * 100).toFixed(1)}% of
              non-PII live requests in the background up to a $
              {(config.data?.shadow_eval?.daily_spend_cap_usd ?? 1.0).toFixed(2)}/day spend cap.
              Enable with one line in <code>config.json</code>:
            </span>

            <code className={styles.hint} data-testid="shadow-config-snippet">
              {`"shadow_eval": { "enabled": true, "sample_rate": ${(config.data?.shadow_eval?.sample_rate ?? 0.02).toString()}, "daily_spend_cap_usd": ${(config.data?.shadow_eval?.daily_spend_cap_usd ?? 1.0).toString()} }`}
            </code>

            <div className={styles.divider} />

            <div className={styles.field}>
              <div className={styles.fieldHead}>
                <label className={styles.label} htmlFor={shadowPreviewId}>
                  Daily cost preview ({shadowPreviewReqPerDay.toLocaleString()} req/day)
                </label>
                <Badge tone="neutral">
                  $
                  {Math.min(
                    config.data?.shadow_eval?.daily_spend_cap_usd ?? 1.0,
                    shadowPreviewReqPerDay *
                      (config.data?.shadow_eval?.sample_rate ?? 0.02) *
                      (config.data?.shadow_eval?.estimated_call_cost_usd ?? 0.002),
                  ).toFixed(3)}
                  /day
                </Badge>
              </div>
              <Slider
                descriptionId={`${shadowPreviewId}-note`}
                id={shadowPreviewId}
                label="Expected daily request volume"
                max={50_000}
                min={500}
                step={500}
                value={shadowPreviewReqPerDay}
                onChange={setShadowPreviewReqPerDay}
              />
              <span
                className={styles.hint}
                data-testid="shadow-cost-preview"
                id={`${shadowPreviewId}-note`}
              >
                {Math.round(
                  shadowPreviewReqPerDay * (config.data?.shadow_eval?.sample_rate ?? 0.02),
                ).toLocaleString()}{" "}
                shadow calls/day · capped at $
                {(config.data?.shadow_eval?.daily_spend_cap_usd ?? 1.0).toFixed(2)}/day
              </span>
            </div>
          </GlassCard>
        </div>
      </div>

      <ConfirmDialog
        confirmLabel={dialogCopy.confirmLabel}
        description={dialogCopy.description}
        onCancel={() => {
          setPendingAction(null);
        }}
        onConfirm={handleConfirmAdmin}
        open={pendingAction !== null}
        pending={actionBusy}
        restoreFocusEl={confirmTriggerEl}
        title={dialogCopy.title}
      />

      <Toast
        description={toast?.description}
        onDismiss={() => {
          setToast(null);
        }}
        open={toast !== null}
        title={toast?.title ?? ""}
        tone={toast?.tone ?? "info"}
      />
    </div>
  );
}
