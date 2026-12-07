import { type FormEvent, type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import {
  AuthErrorBanner,
  Button,
  Chip,
  EmptyState,
  ErrorBoundary,
  GlassCard,
  HeadlineReveal,
  Skeleton,
} from "../../components";
import { askGateway } from "../../lib/api";
import { queryKeys, useExamples } from "../../lib/queries";
import type { GatewayRecord } from "../../lib/types";
import { useQueryClient } from "@tanstack/react-query";
import styles from "./AskPage.module.css";
import { DecisionTrace } from "./DecisionTrace";

const MAX_EXAMPLE_CHIPS = 8;

export function AskPage() {
  const queryClient = useQueryClient();
  const examples = useExamples();

  const [question, setQuestion] = useState("");
  const [selectedExample, setSelectedExample] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [record, setRecord] = useState<GatewayRecord | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const textareaId = useId();

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const submitQuestion = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setPending(true);
    setCancelled(false);
    setError(null);

    try {
      const res = await askGateway({ question: trimmed }, controller.signal);
      if (controller.signal.aborted) return;
      setRecord(res);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.stats }),
        queryClient.invalidateQueries({ queryKey: queryKeys.log }),
      ]);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setCancelled(true);
      } else {
        setError(err);
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setPending(false);
      }
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submitQuestion(question);
  };

  const handleTextareaKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      void submitQuestion(question);
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
  };

  const handleExampleClick = (promptText: string) => {
    setSelectedExample(promptText);
    setQuestion(promptText);
    void submitQuestion(promptText);
  };

  const exampleList = (examples.data ?? []).slice(0, MAX_EXAMPLE_CHIPS);

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <HeadlineReveal className={styles.title} text="Ask through the gateway" />
        <p className={styles.subtitle}>
          Inspect every stage: cache similarity, slot guard verification, router P(hard), model
          tier, and cost savings.
        </p>
      </header>

      <GlassCard className={styles.promptCard} enterIndex={0}>
        <form className={styles.form} onSubmit={handleSubmit}>
          <label className={styles.textareaLabel} htmlFor={textareaId}>
            Prompt
          </label>
          <textarea
            className={styles.textarea}
            id={textareaId}
            onChange={(e) => {
              setQuestion(e.target.value);
              if (selectedExample && e.target.value !== selectedExample) {
                setSelectedExample(null);
              }
            }}
            onKeyDown={handleTextareaKeyDown}
            placeholder="e.g. What is the price of the Pro plan?"
            rows={4}
            value={question}
          />
          <div className={styles.formFooter}>
            <span className={styles.hint}>Cmd/Ctrl + Enter to send · up to 500 characters</span>
            <div className={styles.actionsRow}>
              {pending && (
                <Button onClick={handleCancel} variant="ghost">
                  Cancel
                </Button>
              )}
              <Button disabled={!question.trim()} loading={pending} type="submit" variant="primary">
                ▶ Begin
              </Button>
            </div>
          </div>
        </form>

        <div className={styles.examplesBlock}>
          <span className={styles.examplesLabel}>Example prompts</span>
          {examples.isPending && (
            <div aria-busy="true" className={styles.chipsWrap}>
              <Skeleton height="2.75rem" variant="rect" width="11rem" />
              <Skeleton height="2.75rem" variant="rect" width="13rem" />
              <Skeleton height="2.75rem" variant="rect" width="10rem" />
            </div>
          )}
          {examples.isError && (
            <div className={styles.actionsRow} role="alert">
              <span className={styles.hint}>Could not load examples from /api/examples.</span>
              <Button
                loading={examples.isFetching}
                onClick={() => {
                  void examples.refetch();
                }}
                variant="ghost"
              >
                Try again
              </Button>
            </div>
          )}
          {examples.isSuccess && exampleList.length > 0 && (
            <div className={styles.chipsWrap}>
              {exampleList.map((ex) => (
                <Chip
                  key={ex}
                  onClick={() => {
                    handleExampleClick(ex);
                  }}
                  selected={selectedExample === ex}
                >
                  {ex}
                </Chip>
              ))}
            </div>
          )}
        </div>
      </GlassCard>

      {pending && (
        <GlassCard aria-live="polite" className={styles.loaderCard} role="status" tint="violet">
          <div className={styles.loaderLeft}>
            <div aria-hidden="true" className={styles.breatheOrb} />
            <div>
              <div className={styles.loaderTitle}>Routing your prompt…</div>
              <div className={styles.loaderSub}>
                Checking semantic cache, slot guard, and model tiers.
              </div>
            </div>
          </div>
          <Button onClick={handleCancel} variant="ghost">
            Cancel request
          </Button>
        </GlassCard>
      )}

      {cancelled && !pending && (
        <GlassCard role="status">
          <p className={styles.stepBody}>Request cancelled.</p>
        </GlassCard>
      )}

      {error !== null && (
        <AuthErrorBanner
          error={error}
          onRetry={() => {
            void submitQuestion(question);
          }}
          retrying={pending}
          title="Gateway could not complete this prompt"
        />
      )}

      {!pending && !record && error === null && !cancelled && (
        <EmptyState
          description="Submit a question or click an example chip above to trace cache similarity, slot guard checks, and routing decisions."
          icon="✦"
          title="No prompt traced yet"
        />
      )}

      {record && (
        <ErrorBoundary
          compact
          fallbackTitle="Could not display decision trace"
          resetKey={record.response_id}
        >
          <DecisionTrace key={record.response_id} record={record} />
        </ErrorBoundary>
      )}
    </div>
  );
}
