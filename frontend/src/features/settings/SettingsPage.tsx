import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useId, useState } from "react";
import {
  AuthErrorBanner,
  Badge,
  Button,
  ChipGroup,
  ConfirmDialog,
  ErrorBoundary,
  GlassCard,
  HeadlineReveal,
  Input,
  Skeleton,
  Switch,
  Toast,
  type ToastAction,
  type ToastTone,
} from "../../components";
import { clearAuthCredentials, setAuthCredentials, useAuthCredentials } from "../../lib/authStore";
import { setHapticsEnabled, useHapticsEnabled } from "../../lib/haptics";
import {
  describeMoodReason,
  MOOD_PREFERENCE_OPTIONS,
  MOOD_THEMES,
  setMoodPreference,
  useMoodController,
} from "../../lib/moodStore";
import {
  describeMotionReason,
  MOTION_MODE_OPTIONS,
  setMotionPreference,
  useMotionSettings,
} from "../../lib/motionStore";
import { useHealth, usePurgeCache, useReplay, useReset, useStats } from "../../lib/queries";
import { type GatewayMode, isPopulatedStats } from "../../lib/types";
import { useStaleFlag } from "../../lib/useConnectionStatus";
import styles from "./SettingsPage.module.css";

interface SettingsToastState {
  title: string;
  description: string;
  tone: ToastTone;
  action?: ToastAction;
}

type PendingAdminConfirm =
  | { kind: "replay" }
  | { kind: "reset"; nextGuard: boolean; reason: "reset" | "guard" }
  | { kind: "purge"; entryId: string; namespace: string };

function detectGatewayMode(
  healthData: ReturnType<typeof useHealth>["data"],
  statsData: ReturnType<typeof useStats>["data"],
): GatewayMode | null {
  if (healthData?.mode) return healthData.mode;
  if (statsData?.mode) return statsData.mode;
  if (statsData && isPopulatedStats(statsData)) {
    if (statsData.accuracy === null || statsData.baseline_cost_estimated) {
      return "live";
    }
    return "simulated";
  }
  return null;
}

export function SettingsPage() {
  const qc = useQueryClient();
  const { preference: moodPreference, activeMood } = useMoodController(qc);
  const {
    preference: motionPreference,
    mode: motionMode,
    osReduced,
    isOverridingOs,
  } = useMotionSettings();
  const creds = useAuthCredentials();
  const health = useHealth();
  const stats = useStats({ pollMs: false });
  const replay = useReplay();
  const reset = useReset();
  const purge = usePurgeCache();

  const stale = useStaleFlag(health.dataUpdatedAt, Boolean(health.data));

  const [apiKey, setApiKey] = useState(creds.apiKey);
  const [adminToken, setAdminToken] = useState(creds.adminToken);
  const [tenantId, setTenantId] = useState(creds.tenantId);
  const [rememberInTab, setRememberInTab] = useState(creds.rememberInTab);
  const hapticsEnabled = useHapticsEnabled();
  const [tenantInvalid, setTenantInvalid] = useState(false);
  const [tenantShakeKey, setTenantShakeKey] = useState(0);

  const [purgeEntryId, setPurgeEntryId] = useState("");
  const [purgeNamespace, setPurgeNamespace] = useState("");
  const [confirmAction, setConfirmAction] = useState<PendingAdminConfirm | null>(null);
  const [lastAdminError, setLastAdminError] = useState<{
    title: string;
    error: unknown;
  } | null>(null);
  const [toast, setToast] = useState<SettingsToastState | null>(null);

  const apiKeyId = useId();
  const adminTokenId = useId();
  const tenantIdId = useId();
  const thresholdId = useId();
  const purgeEntryInputId = useId();
  const purgeNsInputId = useId();

  const hasStoredCreds = Boolean(creds.apiKey || creds.adminToken);
  const detectedMode = detectGatewayMode(health.data, stats.data);

  const exposedGuard =
    health.data?.guard ?? (stats.data && "guard" in stats.data ? (stats.data.guard ?? null) : null);
  const guardExposed = exposedGuard !== null;

  const exposedThreshold =
    health.data?.similarity_threshold ??
    (stats.data && "similarity_threshold" in stats.data
      ? (stats.data.similarity_threshold ?? null)
      : null);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedTenant = tenantId.trim();
    if (trimmedTenant && !/^[a-zA-Z0-9._-]+$/.test(trimmedTenant)) {
      setTenantInvalid(true);
      setTenantShakeKey((k) => k + 1);
      return;
    }
    setTenantInvalid(false);
    const prev = { ...creds };
    setAuthCredentials({ apiKey, adminToken, tenantId, rememberInTab });
    setToast({
      title: "Credentials updated in memory",
      description: rememberInTab
        ? "Attached to requests and saved in sessionStorage for this tab only."
        : "Held in memory only (will clear on reload or tab close).",
      tone: "success",
      action: {
        label: "Undo",
        onClick: () => {
          setAuthCredentials(prev);
          setApiKey(prev.apiKey);
          setAdminToken(prev.adminToken);
          setTenantId(prev.tenantId);
          setRememberInTab(prev.rememberInTab);
          setToast(null);
        },
      },
    });
  };

  const handleRememberToggle = (nextRemember: boolean) => {
    setRememberInTab(nextRemember);
    setAuthCredentials({ rememberInTab: nextRemember });
  };

  const handleClear = () => {
    const prev = { ...creds };
    clearAuthCredentials();
    setApiKey("");
    setAdminToken("");
    setTenantId("");
    setRememberInTab(false);
    setToast(
      prev.apiKey || prev.adminToken || prev.tenantId
        ? {
            title: "Credentials cleared",
            description: "Removed credentials from memory and tab sessionStorage.",
            tone: "info",
            action: {
              label: "Undo",
              onClick: () => {
                setAuthCredentials(prev);
                setApiKey(prev.apiKey);
                setAdminToken(prev.adminToken);
                setTenantId(prev.tenantId);
                setRememberInTab(prev.rememberInTab);
                setToast({
                  title: "Credentials restored",
                  description: "Restored previous in-memory credentials.",
                  tone: "success",
                });
              },
            },
          }
        : null,
    );
  };

  const executeConfirmedAction = () => {
    if (!confirmAction) return;
    setLastAdminError(null);

    if (confirmAction.kind === "replay") {
      setToast({
        title: "Replay started",
        description: "Simulating 300 requests through the gateway…",
        tone: "info",
      });
      replay.mutate(
        { n: 300 },
        {
          onSuccess: (res) => {
            setConfirmAction(null);
            setLastAdminError(null);
            setToast({
              title: "Replay complete",
              description: `Replayed ${String(res.n)} requests through the gateway.`,
              tone: "success",
            });
          },
          onError: (err) => {
            setConfirmAction(null);
            setToast(null);
            setLastAdminError({ title: "Replay failed", error: err });
          },
        },
      );
      return;
    }

    if (confirmAction.kind === "reset") {
      const { nextGuard, reason } = confirmAction;
      reset.mutate(
        { guard: nextGuard },
        {
          onSuccess: () => {
            setConfirmAction(null);
            setLastAdminError(null);
            setToast({
              title:
                reason === "guard"
                  ? nextGuard
                    ? "Slot guard enabled"
                    : "Slot guard disabled"
                  : "Reset done",
              description:
                reason === "guard"
                  ? "Gateway reset with updated slot guard mode."
                  : "Gateway cache and request log cleared.",
              tone: "success",
            });
          },
          onError: (err) => {
            setConfirmAction(null);
            setLastAdminError({
              title: reason === "guard" ? "Slot guard update failed" : "Reset failed",
              error: err,
            });
          },
        },
      );
      return;
    }

    const { entryId, namespace } = confirmAction;
    purge.mutate(
      {
        entry_id: entryId || undefined,
        namespace: namespace || undefined,
      },
      {
        onSuccess: (res) => {
          setConfirmAction(null);
          setLastAdminError(null);
          setPurgeEntryId("");
          setPurgeNamespace("");
          setToast({
            title: "Cache purged",
            description: `Removed ${String(res.deleted_entries)} cache entr${res.deleted_entries === 1 ? "y" : "ies"}.`,
            tone: "success",
          });
        },
        onError: (err) => {
          setConfirmAction(null);
          setLastAdminError({ title: "Cache purge failed", error: err });
        },
      },
    );
  };

  const confirmBusy = replay.isPending || reset.isPending || purge.isPending;

  const confirmDialogTitle =
    confirmAction?.kind === "replay"
      ? "Replay 300 simulated requests?"
      : confirmAction?.kind === "reset"
        ? confirmAction.reason === "guard"
          ? `${confirmAction.nextGuard ? "Enable" : "Disable"} slot guard & reset gateway?`
          : "Reset gateway cache and log?"
        : "Purge cache entries?";

  const confirmDialogDescription =
    confirmAction?.kind === "replay"
      ? "Runs 300 synthetic prompts through the gateway. Requires X-Admin-Token."
      : confirmAction?.kind === "reset"
        ? "Clears all cached entries and logged requests on the backend. Requires X-Admin-Token."
        : confirmAction?.kind === "purge"
          ? `Deletes matching semantic cache entries (${confirmAction.entryId ? `entry_id=${confirmAction.entryId}` : ""}${confirmAction.entryId && confirmAction.namespace ? ", " : ""}${confirmAction.namespace ? `namespace=${confirmAction.namespace}` : ""}). Requires X-Admin-Token.`
          : "";

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.titleBlock}>
          <HeadlineReveal
            className={styles.heading}
            id="settings-title"
            text="Settings & Credentials"
          />
          <p className={styles.lead}>
            Manage session credentials, inspect gateway operating mode, and run admin-only controls.
          </p>
        </div>
        {stale.isStale && <Badge tone="warning">Stale status</Badge>}
      </header>

      {health.isPending && stats.isPending && (
        <div
          aria-busy="true"
          className={styles.healthSkeleton}
          data-testid="settings-health-skeleton"
        >
          <Skeleton height="100%" variant="rect" />
        </div>
      )}

      {health.isError && (
        <AuthErrorBanner
          error={health.error}
          onRetry={() => {
            void health.refetch();
          }}
          retrying={health.isFetching}
          title="Health check failed"
        />
      )}

      {stats.isError && (
        <AuthErrorBanner
          error={stats.error}
          onRetry={() => {
            void stats.refetch();
          }}
          retrying={stats.isFetching}
          title="Mode check failed"
        />
      )}

      {detectedMode === "simulated" && (
        <GlassCard
          className={styles.modeBanner}
          data-mode="simulated"
          data-testid="mode-banner"
          enterIndex={0}
          enterRole="hero"
          role="note"
          tint="violet"
        >
          <div className={styles.modeBannerRow}>
            <Badge tone="warning">Simulated mode</Badge>
            <strong className={styles.modeText}>
              Simulated models: accuracy figures are not from real LLMs
            </strong>
          </div>
          <p className={styles.optionHint}>
            Responses and correctness evaluations come from SimulatedEvaluator benchmark questions.
          </p>
        </GlassCard>
      )}

      {detectedMode === "live" && (
        <GlassCard
          className={styles.modeBanner}
          data-mode="live"
          data-testid="mode-banner"
          enterIndex={0}
          role="note"
          tint="indigo"
        >
          <div className={styles.modeBannerRow}>
            <Badge tone="cache">Live mode</Badge>
            <strong className={styles.modeText}>Baseline cost is an estimate</strong>
          </div>
          <p className={styles.optionHint}>
            Requests route to configured model providers and always-large baseline spend is
            estimated from token counts.
          </p>
        </GlassCard>
      )}

      <ErrorBoundary compact fallbackTitle="Credentials unavailable">
        <GlassCard className={styles.cardStack} enterIndex={1}>
          <div className={styles.sectionHeader}>
            <h2 className={styles.sectionTitle}>Credentials &amp; Tenant</h2>
            <Badge tone={hasStoredCreds ? "cache" : "neutral"}>
              {creds.rememberInTab ? "sessionStorage (this tab)" : "memory only"}
            </Badge>
          </div>

          {!hasStoredCreds && (
            <div className={styles.unconfiguredNotice} role="status">
              <span aria-hidden="true" className={styles.noticeIcon}>
                ⚙
              </span>
              <div className={styles.noticeBody}>
                <h3 className={styles.noticeTitle}>No credentials set</h3>
                <p className={styles.optionHint}>
                  Using default unauthenticated tenant unless an API key or admin token is supplied
                  below.
                </p>
              </div>
            </div>
          )}

          <form className={styles.form} onSubmit={handleSubmit}>
            <div className={styles.fieldGrid}>
              <div className={styles.fieldGroup}>
                <label className={styles.label} htmlFor={apiKeyId}>
                  API Key (X-API-Key)
                </label>
                <Input
                  autoComplete="off"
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
                <Input
                  autoComplete="off"
                  id={adminTokenId}
                  onChange={(e) => {
                    setAdminToken(e.target.value);
                  }}
                  placeholder="GATEWAY_ADMIN_TOKEN"
                  type="password"
                  value={adminToken}
                />
              </div>
            </div>

            <div className={styles.fieldGroup}>
              <label className={styles.label} htmlFor={tenantIdId}>
                Tenant ID (X-Tenant-ID when API key auth is disabled)
              </label>
              <Input
                autoComplete="off"
                id={tenantIdId}
                invalid={tenantInvalid}
                onChange={(e) => {
                  const val = e.target.value;
                  setTenantId(val);
                  if (tenantInvalid && (!val.trim() || /^[a-zA-Z0-9._-]+$/.test(val.trim()))) {
                    setTenantInvalid(false);
                  }
                }}
                placeholder="default"
                shakeKey={tenantShakeKey}
                type="text"
                value={tenantId}
              />
              {tenantInvalid && (
                <span className={styles.optionHint} role="alert">
                  Tenant ID may only contain letters, numbers, dots, underscores, or hyphens.
                </span>
              )}
            </div>

            <div className={styles.optionRow}>
              <Switch
                checked={rememberInTab}
                label="Remember for this tab (sessionStorage only)"
                onCheckedChange={handleRememberToggle}
              />
              <span className={styles.optionHint}>
                Credentials stay out of localStorage and clear automatically when this browser tab
                closes.
              </span>
            </div>

            <div className={styles.optionRow}>
              <Switch
                checked={hapticsEnabled}
                label="Haptic feedback on mobile"
                onCheckedChange={(next) => {
                  setHapticsEnabled(next);
                }}
              />
              <span className={styles.optionHint}>
                Sends a 10 ms tactile pulse via navigator.vibrate(10) on mobile for key actions.
              </span>
            </div>

            <div className={styles.actionsRow}>
              <Button type="submit" variant="primary">
                Save
              </Button>
              <Button onClick={handleClear} variant="ghost">
                Clear
              </Button>
            </div>
          </form>
        </GlassCard>
      </ErrorBoundary>

      <ErrorBoundary compact fallbackTitle="Controls unavailable">
        <GlassCard className={styles.cardStack} enterIndex={2}>
          <div className={styles.sectionHeader}>
            <h2 className={styles.sectionTitle}>Gateway Policy Controls</h2>
            <Badge tone="neutral">backend capabilities</Badge>
          </div>

          <div className={styles.controlRow}>
            <div className={styles.controlInfo}>
              <span className={styles.controlTitle}>Slot guard</span>
              <span className={styles.optionHint}>
                {guardExposed
                  ? `Currently ${exposedGuard ? "enabled" : "disabled"}. Toggling resets cache & log (admin-only).`
                  : "Disabled: backend does not expose slot guard status before traffic is recorded."}
              </span>
            </div>
            <Switch
              checked={Boolean(exposedGuard)}
              disabled={!guardExposed || reset.isPending}
              label={guardExposed ? (exposedGuard ? "Guard on" : "Guard off") : "Not exposed"}
              onCheckedChange={(nextVal) => {
                setConfirmAction({ kind: "reset", nextGuard: nextVal, reason: "guard" });
              }}
            />
          </div>

          <div className={styles.controlRow}>
            <div className={styles.controlInfo}>
              <label className={styles.controlTitle} htmlFor={thresholdId}>
                Similarity threshold
              </label>
              <span className={styles.optionHint}>
                {exposedThreshold !== null
                  ? `Backend threshold: ${exposedThreshold.toFixed(2)} (read-only unless runtime update API is added).`
                  : "Disabled: backend loads cache similarity threshold statically from config.json and does not expose a runtime endpoint."}
              </span>
            </div>
            <input
              aria-label="Similarity threshold"
              className={styles.rangeInput}
              disabled
              id={thresholdId}
              max={1}
              min={0.5}
              readOnly
              step={0.01}
              type="range"
              value={exposedThreshold ?? 0.8}
            />
          </div>
        </GlassCard>
      </ErrorBoundary>

      <ErrorBoundary compact fallbackTitle="Mood settings unavailable">
        <GlassCard className={styles.cardStack} data-testid="mood-settings-card" enterIndex={3}>
          <div className={styles.sectionHeader}>
            <h2 className={styles.sectionTitle}>Mood &amp; Appearance</h2>
            <Badge
              data-testid="active-mood-badge"
              tone={
                activeMood === "alert"
                  ? "warning"
                  : activeMood === "hit-streak"
                    ? "cache"
                    : "neutral"
              }
            >
              {describeMoodReason(moodPreference, activeMood)}
            </Badge>
          </div>

          <p className={styles.optionHint}>
            Shifts background aurora, 3D orb, chart palettes, and logo glow in 700 ms based on live
            stats, system light/dark, time of day, or your pinned choice.
          </p>

          <ChipGroup
            ariaLabel="Mood mode selector"
            bare
            items={MOOD_PREFERENCE_OPTIONS}
            onChange={(nextVal) => {
              setMoodPreference(nextVal);
            }}
            value={moodPreference}
          />

          <div aria-label="Theme mood presets" className={styles.moodSwatches} role="group">
            {MOOD_THEMES.map((themeInfo) => {
              const isSelected = activeMood === themeInfo.id;
              return (
                <button
                  aria-pressed={isSelected}
                  className={
                    isSelected
                      ? `${styles.moodSwatchCard} ${styles.moodSwatchActive}`
                      : styles.moodSwatchCard
                  }
                  data-testid={`mood-swatch-${themeInfo.id}`}
                  key={themeInfo.id}
                  onClick={() => {
                    setMoodPreference(themeInfo.id);
                  }}
                  type="button"
                >
                  <span
                    aria-hidden="true"
                    className={styles.moodSwatchDot}
                    style={{ background: themeInfo.swatch }}
                  />
                  <span className={styles.moodSwatchBody}>
                    <span className={styles.moodSwatchName}>{themeInfo.label}</span>
                    <span className={styles.moodSwatchDesc}>{themeInfo.description}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </GlassCard>
      </ErrorBoundary>

      <ErrorBoundary compact fallbackTitle="Motion settings unavailable">
        <GlassCard className={styles.cardStack} data-testid="motion-settings-card" enterIndex={3}>
          <div className={styles.sectionHeader}>
            <h2 className={styles.sectionTitle}>Motion</h2>
            <Badge data-testid="active-motion-badge" tone={isOverridingOs ? "cache" : "neutral"}>
              {describeMotionReason(motionPreference, motionMode, osReduced)}
            </Badge>
          </div>

          <p className={styles.optionHint}>
            Choose Full, Reduced, or Off to control CSS animations, 2D/3D canvases, WebGL shaders,
            and View Transitions. Selecting an option overrides the OS setting.
          </p>

          <ChipGroup
            ariaLabel="Motion setting"
            items={MOTION_MODE_OPTIONS.map((opt) => ({ id: opt.id, label: opt.label }))}
            onChange={(nextVal) => {
              setMotionPreference(nextVal);
            }}
            value={motionMode}
          />

          <div className={styles.actionsRow}>
            <span className={styles.optionHint}>
              {MOTION_MODE_OPTIONS.find((opt) => opt.id === motionMode)?.description}
            </span>
            {isOverridingOs && (
              <Button
                onClick={() => {
                  setMotionPreference("system");
                }}
                variant="ghost"
              >
                Follow OS default
              </Button>
            )}
          </div>
        </GlassCard>
      </ErrorBoundary>

      <ErrorBoundary compact fallbackTitle="Admin actions unavailable">
        <GlassCard className={styles.cardStack} enterIndex={3}>
          <div className={styles.sectionHeader}>
            <h2 className={styles.sectionTitle}>Admin Actions</h2>
            <Badge tone="warning">Requires X-Admin-Token</Badge>
          </div>

          <div className={styles.actionsRow}>
            <Button
              loading={replay.isPending}
              onClick={() => {
                setConfirmAction({ kind: "replay" });
              }}
              variant="ghost"
            >
              Replay 300
            </Button>
            <Button
              loading={reset.isPending}
              onClick={() => {
                setConfirmAction({
                  kind: "reset",
                  nextGuard: exposedGuard ?? true,
                  reason: "reset",
                });
              }}
              variant="ghost"
            >
              Reset
            </Button>
          </div>

          <div className={styles.purgeRow}>
            <div className={styles.fieldGrid}>
              <div className={styles.fieldGroup}>
                <label className={styles.label} htmlFor={purgeEntryInputId}>
                  Cache Entry ID (optional)
                </label>
                <Input
                  id={purgeEntryInputId}
                  onChange={(e) => {
                    setPurgeEntryId(e.target.value);
                  }}
                  placeholder="entry-uuid"
                  type="text"
                  value={purgeEntryId}
                />
              </div>

              <div className={styles.fieldGroup}>
                <label className={styles.label} htmlFor={purgeNsInputId}>
                  Namespace (optional)
                </label>
                <Input
                  id={purgeNsInputId}
                  onChange={(e) => {
                    setPurgeNamespace(e.target.value);
                  }}
                  placeholder="default"
                  type="text"
                  value={purgeNamespace}
                />
              </div>
            </div>

            <div className={styles.actionsRow}>
              <Button
                disabled={!purgeEntryId.trim() && !purgeNamespace.trim()}
                loading={purge.isPending}
                onClick={() => {
                  setConfirmAction({
                    kind: "purge",
                    entryId: purgeEntryId.trim(),
                    namespace: purgeNamespace.trim(),
                  });
                }}
                variant="ghost"
              >
                Purge
              </Button>
            </div>
          </div>

          {lastAdminError !== null && (
            <AuthErrorBanner
              error={lastAdminError.error}
              headingLevel="h3"
              title={lastAdminError.title}
            />
          )}
        </GlassCard>
      </ErrorBoundary>

      <ConfirmDialog
        cancelLabel="Cancel"
        confirmLabel="Confirm"
        description={confirmDialogDescription}
        loading={confirmBusy}
        onCancel={() => {
          if (!confirmBusy) {
            setConfirmAction(null);
          }
        }}
        onConfirm={executeConfirmedAction}
        open={confirmAction !== null}
        title={confirmDialogTitle}
      />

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
    </div>
  );
}
