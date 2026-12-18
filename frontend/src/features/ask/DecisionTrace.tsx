import { formatDurationMs, formatUsd } from "../../lib/format";
import type { GatewayRecord } from "../../lib/types";
import {
  Badge,
  type BadgeTone,
  Button,
  GlassCard,
  type GlassCardTint,
  PrismIcon,
} from "../../components";
import styles from "./DecisionTrace.module.css";

export interface DecisionTraceProps {
  record: GatewayRecord;
  onFeedback?: (thumbsDown: boolean) => void;
  feedbackPending?: boolean;
  feedbackSent?: "up" | "down" | null;
  feedbackQuarantined?: boolean;
  feedbackError?: string | null;
}

function tierTint(model: string): GlassCardTint {
  if (model === "cache") return "teal";
  if (model === "small") return "violet";
  return "indigo";
}

function tierBadgeTone(model: string): BadgeTone {
  if (model === "cache") return "cache";
  if (model === "small") return "small";
  if (model === "large") return "large";
  return "neutral";
}

export function DecisionTrace({
  record,
  onFeedback,
  feedbackPending = false,
  feedbackSent = null,
  feedbackQuarantined = false,
  feedbackError = null,
}: DecisionTraceProps) {
  const guardBlocked = record.cache_reason === "blocked by slot guard";
  const cardTint = tierTint(record.model);
  const badgeTone = tierBadgeTone(record.model);
  const savedDelta = Math.max(0, record.baseline_cost_usd - record.cost_usd);
  const pHardPct =
    typeof record.p_hard === "number"
      ? Math.round(Math.min(1, Math.max(0, record.p_hard)) * 100)
      : null;

  return (
    <section
      aria-label="Gateway decision trace"
      className={styles.trace}
      data-testid="decision-trace"
    >
      <div className={styles.summaryRow}>
        <div
          style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-2)", alignItems: "center" }}
        >
          <Badge tone={badgeTone}>{record.model}</Badge>
          {record.cache_hit && <Badge tone="cache">Cache hit</Badge>}
          {guardBlocked && <Badge tone="warning">Slot guard blocked</Badge>}
          {record.wrong_cache_hit === true && <Badge tone="danger">Wrong cache hit</Badge>}
          {record.correct === true && <Badge tone="cache">Accurate</Badge>}
          {record.correct === false && <Badge tone="danger">Incorrect</Badge>}
        </div>
        <span className={styles.mono} title={record.response_id}>
          {record.response_id.length > 14
            ? `ID ${record.response_id.slice(0, 8)}…`
            : record.response_id}
        </span>
      </div>

      <div className={styles.metricsRow}>
        <div className={styles.metricItem}>
          <span className={styles.metricLabel}>Cost</span>
          <span className={styles.metricVal} data-testid="trace-cost">
            {formatUsd(record.cost_usd)}
          </span>
        </div>
        <div className={styles.metricItem}>
          <span className={styles.metricLabel}>
            Always-large {record.baseline_cost_estimated ? "estimate" : "baseline"}
          </span>
          <span className={styles.metricVal} data-testid="trace-baseline">
            {formatUsd(record.baseline_cost_usd)}
            {record.baseline_cost_estimated ? " (est.)" : ""}
          </span>
        </div>
        <div className={styles.metricItem}>
          <span className={styles.metricLabel}>Saved</span>
          <span className={styles.metricVal}>{formatUsd(savedDelta)}</span>
        </div>
        <div className={styles.metricItem}>
          <span className={styles.metricLabel}>Latency</span>
          <span className={styles.metricVal} data-testid="trace-latency">
            {formatDurationMs(record.latency_ms)}
          </span>
        </div>
      </div>

      <ol className={styles.timeline}>
        <li className={styles.stepItem}>
          <span
            aria-hidden="true"
            className={`${styles.stepDot} ${record.cache_hit ? styles.stepDotTeal : ""}`}
          />
          <GlassCard className={styles.stepCard} tint={record.cache_hit ? "teal" : cardTint}>
            <div className={styles.stepHead}>
              <h3 className={styles.stepTitle}>1. Cache lookup</h3>
              <Badge tone={record.cache_hit ? "cache" : "neutral"}>
                {record.cache_hit ? "hit" : "miss"}
              </Badge>
            </div>
            <p className={styles.stepMeta}>
              Reason:{" "}
              <span className={styles.mono}>
                {record.cache_reason ?? (record.cache_hit ? "hit" : "miss")}
              </span>
              {typeof record.cache_similarity === "number" && (
                <>
                  {" "}
                  · Similarity:{" "}
                  <span className={styles.mono}>{record.cache_similarity.toFixed(3)}</span>
                </>
              )}
            </p>
            {record.cached_from && (
              <p className={styles.stepMeta}>
                Matched cached prompt: &ldquo;{record.cached_from}&rdquo;
              </p>
            )}
          </GlassCard>
        </li>

        {guardBlocked && (
          <li className={styles.stepItem} data-testid="slot-guard-warning">
            <span aria-hidden="true" className={`${styles.stepDot} ${styles.stepDotAmber}`} />
            <GlassCard className={`${styles.stepCard} ${styles.guardWarning}`} role="note">
              <div className={styles.stepHead}>
                <h3 className={styles.stepTitle}>2. Slot guard intercepted near-miss</h3>
                <Badge tone="warning">Blocked hit</Badge>
              </div>
              <p className={styles.stepMeta}>
                Semantic similarity cleared threshold, but entity/unit slots differed from the
                cached question. Escalated cleanly to router.
              </p>
            </GlassCard>
          </li>
        )}

        <li className={styles.stepItem}>
          <span
            aria-hidden="true"
            className={`${styles.stepDot} ${record.model === "large" ? styles.stepDotIndigo : ""}`}
          />
          <GlassCard className={styles.stepCard} tint={cardTint}>
            <div className={styles.stepHead}>
              <h3 className={styles.stepTitle}>{guardBlocked ? "3. Router" : "2. Router"}</h3>
              <Badge tone={badgeTone}>{record.model}</Badge>
            </div>
            {pHardPct !== null ? (
              <>
                <p className={styles.stepMeta}>
                  Estimated difficulty P(hard): <span className={styles.mono}>{pHardPct}%</span>
                </p>
                <div
                  aria-label={`P(hard) ${String(pHardPct)} percent`}
                  className={styles.barTrack}
                  role="progressbar"
                  aria-valuemax={100}
                  aria-valuemin={0}
                  aria-valuenow={pHardPct}
                >
                  <div className={styles.barFill} style={{ width: `${String(pHardPct)}%` }} />
                </div>
              </>
            ) : (
              <p className={styles.stepMeta}>
                {record.cache_hit
                  ? "Served directly from semantic cache; router bypassed."
                  : "Routed directly to selected tier."}
              </p>
            )}
          </GlassCard>
        </li>

        <li className={styles.stepItem}>
          <span
            aria-hidden="true"
            className={`${styles.stepDot} ${
              record.model === "cache"
                ? styles.stepDotTeal
                : record.model === "large"
                  ? styles.stepDotIndigo
                  : ""
            }`}
          />
          <GlassCard className={styles.stepCard} tint={cardTint}>
            <div className={styles.stepHead}>
              <h3 className={styles.stepTitle}>{guardBlocked ? "4. Model" : "3. Model"}</h3>
              <span className={styles.mono}>
                {record.provider_model ?? record.model} · {record.finish_reason}
              </span>
            </div>
            <p className={styles.stepMeta}>
              Tokens:{" "}
              <span className={styles.mono}>
                {record.input_tokens} in / {record.output_tokens} out
                {record.tokens_estimated ? " (est.)" : ""}
              </span>
            </p>
          </GlassCard>
        </li>

        <li className={styles.stepItem}>
          <span
            aria-hidden="true"
            className={`${styles.stepDot} ${record.model === "cache" ? styles.stepDotTeal : ""}`}
          />
          <GlassCard className={styles.stepCard} tint={cardTint}>
            <div className={styles.stepHead}>
              <h3 className={styles.stepTitle}>{guardBlocked ? "5. Answer" : "4. Answer"}</h3>
            </div>
            {record.error ? (
              <p className={styles.stepMeta} role="alert">
                Upstream error: {record.error}
              </p>
            ) : (
              <p className={styles.answerBody}>{record.answer ?? "No answer text returned."}</p>
            )}

            {onFeedback && (
              <div className={styles.feedbackRow}>
                <span className={styles.stepMeta}>
                  {feedbackQuarantined
                    ? "Cache entry quarantined."
                    : feedbackSent === "up"
                      ? "Feedback recorded: helpful."
                      : feedbackSent === "down"
                        ? "Feedback recorded: marked poor."
                        : "Rate this response"}
                </span>
                <div className={styles.feedbackButtons}>
                  <Button
                    aria-label="Thumbs up"
                    disabled={feedbackPending || feedbackSent !== null}
                    onClick={() => {
                      onFeedback(false);
                    }}
                    variant="ghost"
                  >
                    <PrismIcon interactive name="thumbsUp" size={16} />
                    <span>Helpful</span>
                  </Button>
                  <Button
                    aria-label="Thumbs down"
                    disabled={feedbackPending || feedbackSent !== null}
                    loading={feedbackPending}
                    onClick={() => {
                      onFeedback(true);
                    }}
                    variant="ghost"
                  >
                    <PrismIcon interactive name="thumbsDown" size={16} />
                    <span>Report bad hit</span>
                  </Button>
                </div>
              </div>
            )}
            {feedbackError && (
              <p className={styles.stepMeta} role="alert">
                {feedbackError}
              </p>
            )}
          </GlassCard>
        </li>
      </ol>
    </section>
  );
}
