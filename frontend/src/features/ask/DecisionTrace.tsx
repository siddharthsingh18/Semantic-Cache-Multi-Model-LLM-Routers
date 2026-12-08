import type { CSSProperties } from "react";
import { useState } from "react";
import {
  AuthErrorBanner,
  Badge,
  type BadgeTone,
  Button,
  GlassCard,
  type GlassCardTint,
  StatusIcon,
  Toast,
  type ToastAction,
  Tooltip,
} from "../../components";
import { formatUsd } from "../../lib/format";
import { useFeedback } from "../../lib/queries";
import type { GatewayRecord } from "../../lib/types";
import styles from "./AskPage.module.css";

interface DecisionTraceProps {
  record: GatewayRecord;
}

function tierTint(model: string): GlassCardTint {
  if (model === "cache") return "teal";
  if (model === "small") return "violet";
  return "indigo";
}

function tierBadgeTone(model: string): BadgeTone {
  if (model === "cache") return "cache";
  if (model === "small") return "small";
  return "large";
}

function stepStyle(index: number): CSSProperties {
  return { "--step-index": index } as CSSProperties;
}

export function DecisionTrace({ record }: DecisionTraceProps) {
  const feedback = useFeedback();
  const [voted, setVoted] = useState<"up" | "down" | null>(null);
  const [pendingVote, setPendingVote] = useState<"up" | "down" | null>(null);
  const [lastAttemptVote, setLastAttemptVote] = useState<"up" | "down">("up");
  const [quarantined, setQuarantined] = useState(false);
  const [toastInfo, setToastInfo] = useState<{
    title: string;
    description: string;
    action?: ToastAction;
  } | null>(null);

  const blockedByGuard = record.cache_reason === "blocked by slot guard";
  const hasRouterStep = !record.cache_hit;
  const answerTint = tierTint(record.model);
  const modelTone = tierBadgeTone(record.model);
  const canGiveFeedback = record.response_id.length > 0;

  let stepNum = 1;
  const cacheStep = stepNum++;
  const guardStep = blockedByGuard ? stepNum++ : null;
  const routerStep = hasRouterStep ? stepNum++ : null;
  const modelStep = stepNum++;
  const answerStep = stepNum;

  const pHard = record.p_hard ?? 0;
  const pHardPct = Math.max(0, Math.min(100, pHard * 100));

  const submitVote = (rating: "up" | "down") => {
    if (!canGiveFeedback) return;
    setLastAttemptVote(rating);
    setPendingVote(rating);
    feedback.mutate(
      {
        response_id: record.response_id,
        rating,
        thumbs_down: rating === "down",
        cache_entry_id: record.cache_entry_id,
      },
      {
        onSuccess: (res) => {
          setVoted(rating);
          setQuarantined(res.quarantined);
          setToastInfo({
            title: "Feedback sent",
            description: res.quarantined
              ? "Marked down and quarantined cache entry."
              : rating === "up"
                ? "Marked helpful."
                : "Recorded feedback for this response.",
            action: res.quarantined
              ? undefined
              : {
                  label: "Undo",
                  onClick: () => {
                    setVoted(null);
                    setQuarantined(false);
                    setToastInfo(null);
                  },
                },
          });
        },
        onSettled: () => {
          setPendingVote(null);
        },
      },
    );
  };

  return (
    <section aria-label="Gateway decision trace" className={styles.traceList}>
      {/* Step 1: Cache */}
      <GlassCard
        className={styles.stepCard}
        style={stepStyle(cacheStep - 1)}
        tint={record.cache_hit ? "teal" : undefined}
      >
        <div className={styles.stepHeader}>
          <span className={styles.stepTitle}>{cacheStep} · Cache</span>
          <Badge
            icon={
              record.cache_hit ? (
                <StatusIcon kind="hit" />
              ) : blockedByGuard ? (
                <StatusIcon kind="block" />
              ) : undefined
            }
            tone={record.cache_hit ? "cache" : blockedByGuard ? "warning" : "neutral"}
          >
            {record.cache_hit ? "HIT" : (record.cache_reason ?? "miss")}
          </Badge>
        </div>
        <p className={styles.stepBody}>
          Best similarity{" "}
          <span className={styles.mono}>
            {record.cache_similarity !== null && record.cache_similarity !== undefined
              ? record.cache_similarity.toFixed(3)
              : "–"}
          </span>{" "}
          · reason <span className={styles.mono}>{record.cache_reason ?? "cache disabled"}</span>
        </p>
        {record.cache_hit && record.cached_from && (
          <p className={styles.stepBody}>
            Reused cached answer to: &ldquo;{record.cached_from}&rdquo;
          </p>
        )}
      </GlassCard>

      {/* Optional Step 2: Slot guard warning card */}
      {guardStep !== null && (
        <GlassCard
          className={`${styles.stepCard} ${styles.guardWarning}`}
          role="note"
          style={stepStyle(guardStep - 1)}
        >
          <div className={styles.stepHeader}>
            <span className={styles.stepTitle}>{guardStep} · Slot guard</span>
            <Badge icon={<StatusIcon kind="block" />} tone="warning">
              blocked near-miss
            </Badge>
          </div>
          <p className={styles.stepBody}>
            A semantically similar question was cached, but its plan, number, or intent slots
            differed—so the cached answer was <strong>not</strong> reused.
          </p>
        </GlassCard>
      )}

      {/* Router step on cache miss */}
      {routerStep !== null && (
        <GlassCard className={styles.stepCard} style={stepStyle(routerStep - 1)}>
          <div className={styles.stepHeader}>
            <span className={styles.stepTitle}>{routerStep} · Router</span>
            <Badge tone={modelTone}>{record.model} tier</Badge>
          </div>
          <p className={styles.stepBody}>
            Calibrated difficulty{" "}
            <span className={styles.mono}>
              P(hard) ={" "}
              {record.p_hard !== null && record.p_hard !== undefined
                ? record.p_hard.toFixed(3)
                : "–"}
            </span>
          </p>
          <div
            aria-label={`P(hard) probability ${String(Math.round(pHardPct))}%`}
            aria-valuemax={100}
            aria-valuemin={0}
            aria-valuenow={Math.round(pHardPct)}
            className={styles.probTrack}
            role="progressbar"
          >
            <div className={styles.probFill} style={{ width: `${String(pHardPct)}%` }} />
            <span aria-hidden="true" className={styles.probThreshold} />
          </div>
        </GlassCard>
      )}

      {/* Model & tokens step */}
      <GlassCard className={styles.stepCard} style={stepStyle(modelStep - 1)} tint={answerTint}>
        <div className={styles.stepHeader}>
          <span className={styles.stepTitle}>{modelStep} · Model</span>
          <Badge tone={modelTone}>{record.model}</Badge>
        </div>
        <p className={styles.stepBody}>
          {record.provider_model ? (
            <>
              Provider model <span className={styles.mono}>{record.provider_model}</span> ·{" "}
            </>
          ) : null}
          <span className={styles.mono}>
            {record.input_tokens} in / {record.output_tokens} out tokens
            {record.tokens_estimated ? " (estimate)" : ""}
          </span>
        </p>
      </GlassCard>

      {/* Answer step */}
      <GlassCard className={styles.stepCard} style={stepStyle(answerStep - 1)} tint={answerTint}>
        <div className={styles.stepHeader}>
          <span className={styles.stepTitle}>{answerStep} · Answer</span>
          {record.error || record.finish_reason === "error" ? (
            <Badge icon={<StatusIcon kind="error" />} tone="danger">
              error
            </Badge>
          ) : record.correct === null ? (
            <Badge tone="neutral">not measured</Badge>
          ) : record.correct ? (
            <Badge icon={<StatusIcon kind="success" />} tone="success">
              correct
            </Badge>
          ) : (
            <Badge icon={<StatusIcon kind="error" />} tone="danger">
              wrong
            </Badge>
          )}
        </div>

        <p className={styles.answerText}>{record.answer ?? record.error ?? "No response text."}</p>

        <div className={styles.metricsRow}>
          <div className={styles.metricItem}>
            <span className={styles.metricLabel}>Cost</span>
            <span className={styles.metricValue}>{formatUsd(record.cost_usd)}</span>
          </div>
          <div className={styles.metricItem}>
            <span className={styles.metricLabel}>
              Always-large{record.baseline_cost_estimated ? " (estimate)" : ""}
            </span>
            <span className={styles.metricValue}>{formatUsd(record.baseline_cost_usd)}</span>
          </div>
          <div className={styles.metricItem}>
            <span className={styles.metricLabel}>Latency</span>
            <span className={styles.metricValue}>{Math.round(record.latency_ms)} ms</span>
          </div>
        </div>

        <div className={styles.feedbackBar}>
          <div className={styles.feedbackButtons}>
            {canGiveFeedback ? (
              <>
                <Button
                  aria-label="Thumbs up"
                  aria-pressed={voted === "up"}
                  loading={feedback.isPending && pendingVote === "up"}
                  onClick={() => {
                    submitVote("up");
                  }}
                  variant={voted === "up" ? "primary" : "ghost"}
                >
                  Helpful
                </Button>
                <Button
                  aria-label="Thumbs down"
                  aria-pressed={voted === "down"}
                  loading={feedback.isPending && pendingVote === "down"}
                  onClick={() => {
                    submitVote("down");
                  }}
                  variant={voted === "down" ? "primary" : "ghost"}
                >
                  Incorrect
                </Button>
              </>
            ) : (
              <Tooltip content="Unavailable without a response ID.">
                <span>Feedback unavailable</span>
              </Tooltip>
            )}
          </div>

          {voted && (
            <Badge tone={quarantined ? "warning" : "success"}>
              {quarantined ? "Feedback saved · cache entry quarantined" : "Feedback recorded"}
            </Badge>
          )}
        </div>

        {feedback.isError && (
          <AuthErrorBanner
            error={feedback.error}
            onRetry={() => {
              submitVote(lastAttemptVote);
            }}
            retrying={feedback.isPending}
            title="Feedback failed"
          />
        )}

        <Toast
          action={toastInfo?.action}
          description={toastInfo?.description}
          onDismiss={() => {
            setToastInfo(null);
          }}
          open={toastInfo !== null}
          title={toastInfo?.title ?? ""}
          tone="success"
        />
      </GlassCard>
    </section>
  );
}
