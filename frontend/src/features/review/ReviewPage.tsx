import { useState } from "react";
import {
  AuthErrorBanner,
  Badge,
  Button,
  EmptyState,
  ErrorState,
  GlassCard,
  HeadlineReveal,
  Skeleton,
  Toast,
} from "../../components";
import { GatewayApiError, isAuthError } from "../../lib/api";
import { useReviewQueue, useSubmitReview } from "../../lib/routeQueries";
import type { ReviewDecisionRequest, ReviewQueueItem, ReviewVerdict } from "../../lib/types";
import styles from "./ReviewPage.module.css";

function formatPct(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return `${(val * 100).toFixed(1)}%`;
}

function formatCi(ci: [number, number] | null | undefined): string {
  if (!ci) return "CI collecting samples";
  return `95% CI [${(ci[0] * 100).toFixed(1)}%, ${(ci[1] * 100).toFixed(1)}%]`;
}

function formatTimestamp(tsSec: number): string {
  if (!Number.isFinite(tsSec) || tsSec <= 0) return "—";
  return new Date(tsSec * 1000).toLocaleString();
}

function verdictTone(verdict: ReviewVerdict): "cache" | "warning" | "danger" | "neutral" {
  if (verdict === "valid_hit" || verdict === "small_ok") return "cache";
  if (verdict === "wrong_hit" || verdict === "needs_large") return "danger";
  return "neutral";
}

function verdictLabel(verdict: ReviewVerdict): string {
  if (verdict === "valid_hit") return "Valid hit";
  if (verdict === "wrong_hit") return "Wrong hit";
  if (verdict === "small_ok") return "Small OK";
  if (verdict === "needs_large") return "Needs large";
  return "Dismissed";
}

function ReviewSkeleton() {
  return (
    <div className={styles.page}>
      <Skeleton height="2.25rem" width="14rem" />
      <div className={styles.summaryGrid}>
        {[1, 2, 3].map((k) => (
          <GlassCard key={k} tint="neutral">
            <Skeleton height="5rem" variant="rect" />
          </GlassCard>
        ))}
      </div>
      <GlassCard tint="violet">
        <Skeleton height="8rem" variant="rect" />
      </GlassCard>
    </div>
  );
}

export function ReviewPage() {
  const reviewQuery = useReviewQueue(50);
  const submitReview = useSubmitReview();
  const [notesById, setNotesById] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<{
    title: string;
    description?: string;
    tone?: "info" | "success" | "warning";
  } | null>(null);

  if (reviewQuery.isLoading && !reviewQuery.data) {
    return <ReviewSkeleton />;
  }

  if (reviewQuery.isError && !reviewQuery.data) {
    if (isAuthError(reviewQuery.error)) {
      return (
        <div className={styles.page}>
          <AuthErrorBanner
            error={reviewQuery.error}
            onRetry={() => {
              void reviewQuery.refetch();
            }}
            title="Authentication required"
          />
        </div>
      );
    }
    return (
      <div className={styles.page}>
        <ErrorState
          message={reviewQuery.error.message}
          onRetry={() => {
            void reviewQuery.refetch();
          }}
          title="Review queue unavailable"
        />
      </div>
    );
  }

  const data = reviewQuery.data;
  const acc = data?.accuracy_estimate;
  const judgeLabel = acc?.judge_label ?? "Judge estimate";
  const human = acc?.human_labelled;
  const agreement = acc?.agreement;
  const queue = data?.queue ?? [];
  const history = data?.history ?? [];

  const handleDecision = (item: ReviewQueueItem, req: ReviewDecisionRequest, okTitle: string) => {
    setBusyId(item.cache_entry_id);
    submitReview.mutate(req, {
      onSuccess: () => {
        setBusyId(null);
        setNotesById((prev) => {
          const next = { ...prev };
          delete next[item.cache_entry_id];
          return next;
        });
        setToast({
          title: okTitle,
          description: `Recorded ${verdictLabel(req.verdict)} for ${item.cache_entry_id}.`,
          tone: req.purge ? "warning" : "success",
        });
      },
      onError: (err) => {
        setBusyId(null);
        const msg = err instanceof GatewayApiError ? err.message : "Could not record review.";
        setToast({ title: "Review action failed", description: msg, tone: "warning" });
      },
    });
  };

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <div className={styles.titleGroup}>
          <HeadlineReveal className={styles.title}>Human Review</HeadlineReveal>
          <p className={styles.subtitle}>
            Inspect quarantined cache hits flagged by thumbs-down feedback, compare against
            automated judge estimates, and approve or permanently purge entries.
          </p>
        </div>
        <Badge tone={queue.length > 0 ? "warning" : "cache"}>{String(queue.length)} pending</Badge>
      </div>

      {reviewQuery.isError && data && (
        <ErrorState
          message={reviewQuery.error.message}
          onRetry={() => {
            void reviewQuery.refetch();
          }}
          title="Could not refresh review queue"
        />
      )}

      <section aria-label="Judge vs human accuracy comparison" className={styles.summaryGrid}>
        <GlassCard className={styles.summaryCard} tint="violet">
          <div className={styles.summaryHead}>
            <span className={styles.summaryLabel}>{judgeLabel}</span>
            <Badge tone={(acc?.sample_size ?? 0) >= 20 ? "small" : "warning"}>
              {(acc?.sample_size ?? 0) >= 20 ? "Shadow model" : "Collecting samples"}
            </Badge>
          </div>
          <span className={styles.summaryNumeral} data-testid="review-judge-accuracy">
            {formatPct(acc?.estimate)}
          </span>
          <p className={styles.summaryMeta}>
            n={String(acc?.sample_size ?? 0)} · {formatCi(acc?.ci95)}
          </p>
        </GlassCard>

        <GlassCard className={styles.summaryCard} tint="teal">
          <div className={styles.summaryHead}>
            <span className={styles.summaryLabel}>{human?.label ?? "Human-labelled"}</span>
            <Badge tone={(human?.sample_size ?? 0) > 0 ? "cache" : "neutral"}>
              Operator verified
            </Badge>
          </div>
          <span className={styles.summaryNumeral} data-testid="review-human-accuracy">
            {formatPct(human?.accuracy)}
          </span>
          <p className={styles.summaryMeta}>
            n={String(human?.sample_size ?? 0)} · {formatCi(human?.ci95)}
          </p>
        </GlassCard>

        <GlassCard className={styles.summaryCard} tint="indigo">
          <div className={styles.summaryHead}>
            <span className={styles.summaryLabel}>
              {agreement?.label ?? "Judge vs human agreement"}
            </span>
            <Badge tone="neutral">Paired check</Badge>
          </div>
          <span className={styles.summaryNumeral} data-testid="review-agreement-rate">
            {formatPct(agreement?.agreement_rate)}
          </span>
          <p className={styles.summaryMeta}>
            matched={String(agreement?.matched_samples ?? 0)} · {formatCi(agreement?.ci95)}
          </p>
        </GlassCard>
      </section>

      <section aria-label="Quarantined entries queue" className={styles.section}>
        <div className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>Quarantined Cache Hits</h2>
          <Button
            onClick={() => {
              void reviewQuery.refetch();
            }}
            variant="ghost"
          >
            Refresh queue
          </Button>
        </div>

        {queue.length === 0 ? (
          <EmptyState
            description="Quarantined cache entries appear here whenever a user sends thumbs-down feedback on a semantic cache hit."
            title="No quarantined cache entries awaiting review"
          />
        ) : (
          <div className={styles.queueList}>
            {queue.map((item) => {
              const note = notesById[item.cache_entry_id] ?? "";
              const isBusy = busyId === item.cache_entry_id;
              return (
                <GlassCard
                  className={styles.queueCard}
                  data-testid={`review-item-${item.cache_entry_id}`}
                  key={item.cache_entry_id}
                  tint="violet"
                >
                  <div className={styles.queueTop}>
                    <div className={styles.badges}>
                      <Badge tone="warning">{item.reason ?? "feedback"}</Badge>
                      {typeof item.cache_similarity === "number" && (
                        <Badge tone="neutral">sim {item.cache_similarity.toFixed(3)}</Badge>
                      )}
                      {item.judge_verdict && (
                        <Badge tone="small">Judge estimate: {item.judge_verdict}</Badge>
                      )}
                    </div>
                    <span className={styles.metaCode}>
                      {item.cache_entry_id} · {item.tenant_id ?? "default"}
                    </span>
                  </div>

                  <div className={styles.pairGrid}>
                    <div className={styles.promptBlock}>
                      <span className={styles.promptCaption}>Incoming query</span>
                      <p className={styles.promptText}>{item.question || "Query unavailable"}</p>
                    </div>
                    <div className={styles.promptBlock}>
                      <span className={styles.promptCaption}>Matched cache key</span>
                      <p className={styles.promptText}>
                        {item.cached_from || "Cached prompt unavailable"}
                      </p>
                    </div>
                  </div>

                  {item.answer && (
                    <p className={styles.answerBlock}>Served answer: {item.answer}</p>
                  )}

                  <div className={styles.reviewControls}>
                    <input
                      aria-label={`Review notes for ${item.cache_entry_id}`}
                      className={styles.notesInput}
                      onChange={(e) => {
                        const val = e.target.value;
                        setNotesById((prev) => ({ ...prev, [item.cache_entry_id]: val }));
                      }}
                      placeholder="Optional note (e.g. unit mismatch, paraphrase confirmed)…"
                      type="text"
                      value={note}
                    />
                    <div className={styles.actionRow}>
                      <Button
                        disabled={isBusy}
                        onClick={() => {
                          handleDecision(
                            item,
                            {
                              cache_entry_id: item.cache_entry_id,
                              response_id: item.response_id ?? undefined,
                              verdict: "valid_hit",
                              unquarantine: true,
                              notes: note,
                            },
                            "Approved & unquarantined",
                          );
                        }}
                        variant="primary"
                      >
                        Approve &amp; Unquarantine
                      </Button>
                      <Button
                        disabled={isBusy}
                        onClick={() => {
                          handleDecision(
                            item,
                            {
                              cache_entry_id: item.cache_entry_id,
                              response_id: item.response_id ?? undefined,
                              verdict: "wrong_hit",
                              purge: true,
                              notes: note,
                            },
                            "Purged confirmed wrong hit",
                          );
                        }}
                        variant="ghost"
                      >
                        Confirm Wrong Hit (Purge)
                      </Button>
                      <Button
                        disabled={isBusy}
                        onClick={() => {
                          handleDecision(
                            item,
                            {
                              cache_entry_id: item.cache_entry_id,
                              response_id: item.response_id ?? undefined,
                              verdict: "dismiss",
                              notes: note,
                            },
                            "Entry dismissed",
                          );
                        }}
                        variant="ghost"
                      >
                        Dismiss
                      </Button>
                    </div>
                  </div>
                </GlassCard>
              );
            })}
          </div>
        )}
      </section>

      <section aria-label="Completed review history" className={styles.section}>
        <h2 className={styles.sectionTitle}>Recent Human Labels</h2>
        {history.length === 0 ? (
          <GlassCard tint="neutral">
            <p className={styles.answerBlock}>
              No operator review verdicts have been recorded yet.
            </p>
          </GlassCard>
        ) : (
          <GlassCard tint="neutral">
            <div className={styles.tableScroll}>
              <table className={styles.historyTable}>
                <thead>
                  <tr>
                    <th>Verdict</th>
                    <th>Question</th>
                    <th>Judge estimate</th>
                    <th>Entry</th>
                    <th>Reviewer &amp; notes</th>
                    <th>When</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((row, idx) => (
                    <tr key={`${row.cache_entry_id ?? "row"}-${String(row.ts)}-${String(idx)}`}>
                      <td>
                        <Badge tone={verdictTone(row.verdict)}>{verdictLabel(row.verdict)}</Badge>
                      </td>
                      <td className={styles.historyQuestion}>{row.question || "—"}</td>
                      <td>{row.judge_verdict ?? "—"}</td>
                      <td>
                        <span className={styles.metaCode}>{row.cache_entry_id ?? "—"}</span>
                      </td>
                      <td>{(row.reviewer ?? "operator") + (row.notes ? ` · ${row.notes}` : "")}</td>
                      <td>{formatTimestamp(row.ts)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </GlassCard>
        )}
      </section>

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
