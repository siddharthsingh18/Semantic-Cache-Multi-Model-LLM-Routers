import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  AuthErrorBanner,
  Button,
  EmptyState,
  GlassCard,
  HeadlineReveal,
  PrismIcon,
  SendMorphButton,
  Skeleton,
  Spinner,
  Toast,
  type ToastAction,
} from "../../components";
import { GatewayApiError } from "../../lib/api";
import { queryKeys } from "../../lib/queries";
import { askGateway } from "../../lib/routeApi";
import { useExamples, useFeedback } from "../../lib/routeQueries";
import type { GatewayRecord } from "../../lib/types";
import styles from "./AskPage.module.css";
import { DecisionTrace } from "./DecisionTrace";

export function AskPage() {
  const qc = useQueryClient();
  const examples = useExamples();
  const feedback = useFeedback();

  const [question, setQuestion] = useState("");
  const [promptInvalid, setPromptInvalid] = useState(false);
  const [pending, setPending] = useState(false);
  const [slowReply, setSlowReply] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [record, setRecord] = useState<GatewayRecord | null>(null);
  const [feedbackSent, setFeedbackSent] = useState<"up" | "down" | null>(null);
  const [feedbackQuarantined, setFeedbackQuarantined] = useState(false);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ title: string; action?: ToastAction } | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const textareaId = useId();

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!pending) {
      setSlowReply(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setSlowReply(true);
    }, 2500);
    return () => {
      window.clearTimeout(timer);
    };
  }, [pending]);

  const submitPrompt = async (promptText: string) => {
    const trimmed = promptText.trim();
    if (!trimmed || pending) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setPending(true);
    setError(null);
    setFeedbackSent(null);
    setFeedbackQuarantined(false);
    setFeedbackError(null);

    try {
      const res = await askGateway({ question: trimmed }, controller.signal);
      setRecord(res);
      await Promise.all([
        qc.invalidateQueries({ queryKey: queryKeys.stats }),
        qc.invalidateQueries({ queryKey: queryKeys.log }),
      ]);
    } catch (err) {
      if (err instanceof GatewayApiError && err.code === "aborted") {
        setToast({ title: "Prompt cancelled" });
      } else {
        setError(err);
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setPending(false);
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!question.trim()) {
      setPromptInvalid(false);
      window.requestAnimationFrame(() => {
        setPromptInvalid(true);
      });
      textareaRef.current?.focus();
      return;
    }
    setPromptInvalid(false);
    void submitPrompt(question);
  };

  const handleCancel = () => {
    abortRef.current?.abort();
  };

  const handleFeedback = (thumbsDown: boolean) => {
    if (!record) return;
    setFeedbackError(null);
    feedback.mutate(
      {
        response_id: record.response_id,
        thumbs_down: thumbsDown,
        cache_entry_id: record.cache_entry_id,
      },
      {
        onSuccess: (res) => {
          setFeedbackSent(thumbsDown ? "down" : "up");
          setFeedbackQuarantined(res.quarantined);
          setToast({ title: res.quarantined ? "Cache entry quarantined" : "Feedback saved" });
        },
        onError: (err) => {
          setFeedbackError(err instanceof Error ? err.message : "Could not record feedback.");
        },
      },
    );
  };

  const samplePrompts = examples.data?.slice(0, 6) ?? [];

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <HeadlineReveal className={styles.title}>Ask</HeadlineReveal>
        <p className={styles.subtitle}>
          Trace semantic cache lookup, near-miss slot guard checks, and cost-aware tier routing.
        </p>
      </div>

      <div className={styles.askGrid}>
        <div className={styles.askLeft}>
          <GlassCard tint="violet">
            <form className={styles.composer} onSubmit={handleSubmit}>
              <label className={styles.label} htmlFor={textareaId}>
                Prompt
              </label>
              <textarea
                aria-invalid={promptInvalid ? "true" : undefined}
                className={styles.textarea}
                data-invalid={promptInvalid ? "true" : undefined}
                id={textareaId}
                onAnimationEnd={() => {
                  setPromptInvalid(false);
                }}
                onChange={(e) => {
                  setPromptInvalid(false);
                  setQuestion(e.target.value);
                }}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                    e.preventDefault();
                    if (!question.trim()) {
                      setPromptInvalid(true);
                    } else {
                      void submitPrompt(question);
                    }
                  }
                }}
                placeholder="Ask a support or billing question..."
                ref={textareaRef}
                value={question}
              />

              <div className={styles.composerFooter}>
                <div className={styles.examplesGroup}>
                  {examples.isPending && <Skeleton height="2.25rem" width="14rem" />}
                  {examples.isError && (
                    <div className={styles.actions} role="alert">
                      <span className={styles.hint}>Sample prompts unavailable.</span>
                      <Button
                        loading={examples.isFetching}
                        onClick={() => {
                          void examples.refetch();
                        }}
                        variant="ghost"
                      >
                        Retry examples
                      </Button>
                    </div>
                  )}
                  {samplePrompts.length > 0 && (
                    <>
                      <span className={styles.examplesLabel}>Sample prompts</span>
                      <div className={styles.promptList}>
                        {samplePrompts.map((sample, idx) => (
                          <button
                            className={[
                              styles.promptItem,
                              question === sample ? styles.promptItemSelected : "",
                            ]
                              .filter(Boolean)
                              .join(" ")}
                            key={sample}
                            onClick={() => {
                              setQuestion(sample);
                              void submitPrompt(sample);
                            }}
                            type="button"
                          >
                            <span aria-hidden="true" className={styles.promptIndex}>
                              {String(idx + 1).padStart(2, "0")}
                            </span>
                            <span className={styles.promptText}>{sample}</span>
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </div>

                <div className={styles.actions}>
                  {pending && (
                    <Button onClick={handleCancel} variant="ghost">
                      Cancel
                    </Button>
                  )}
                  {!pending && question.trim().length > 0 && (
                    <Button
                      onClick={() => {
                        const draft = question;
                        setQuestion("");
                        setToast({
                          title: "Prompt cleared",
                          action: {
                            label: "Undo",
                            onClick: () => {
                              setQuestion(draft);
                              setToast(null);
                            },
                          },
                        });
                      }}
                      variant="ghost"
                    >
                      Clear
                    </Button>
                  )}
                  <SendMorphButton
                    disabled={!question.trim()}
                    onCancel={handleCancel}
                    pending={pending}
                  />
                </div>
              </div>
            </form>
          </GlassCard>
        </div>

        <div className={styles.askRight}>
          {pending && (
            <GlassCard className={styles.pendingCard} role="status" tint="teal">
              <div className={styles.pendingCopy}>
                <Spinner size="md" />
                <div>
                  <strong>Running cache lookup and model routing</strong>
                  <p className={styles.hint}>
                    {slowReply
                      ? "Still waiting upstream — cancel anytime."
                      : "Checking cache and slot guard…"}
                  </p>
                </div>
              </div>
              <Button onClick={handleCancel} variant="ghost">
                Cancel
              </Button>
            </GlassCard>
          )}

          {error !== null && (
            <AuthErrorBanner
              error={error}
              onRetry={() => {
                void submitPrompt(question);
              }}
              retrying={pending}
              title="Prompt failed"
            />
          )}

          {!pending && record && (
            <DecisionTrace
              feedbackError={feedbackError}
              feedbackPending={feedback.isPending}
              feedbackQuarantined={feedbackQuarantined}
              feedbackSent={feedbackSent}
              onFeedback={handleFeedback}
              record={record}
            />
          )}

          {!pending && !record && error === null && (
            <EmptyState
              description="Submit a prompt or select a sample chip to inspect semantic cache hit similarity, slot guard checks, and tier spend."
              icon={<PrismIcon name="ask" size={22} />}
              title="Ready to trace"
            />
          )}
        </div>
      </div>

      <Toast
        action={toast?.action}
        onDismiss={() => {
          setToast(null);
        }}
        open={toast !== null}
        title={toast?.title ?? ""}
        tone="info"
      />
    </div>
  );
}
