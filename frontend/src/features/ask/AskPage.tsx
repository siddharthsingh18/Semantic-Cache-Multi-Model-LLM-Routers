import { type FormEvent, type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import {
  AuthErrorBanner,
  BrandMark,
  Button,
  ChipGroup,
  EmptyState,
  ErrorBoundary,
  GlassCard,
  HeadlineReveal,
  SendStopButton,
  Skeleton,
  TextArea,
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
  const [promptInvalid, setPromptInvalid] = useState(false);
  const [invalidShakeKey, setInvalidShakeKey] = useState(0);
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
    if (!trimmed || trimmed.length > 500) {
      setPromptInvalid(true);
      setInvalidShakeKey((k) => k + 1);
      return;
    }
    setPromptInvalid(false);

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

      <GlassCard className={styles.promptCard} enterIndex={0} enterRole="hero">
        <form className={styles.form} onSubmit={handleSubmit}>
          <label className={styles.textareaLabel} htmlFor={textareaId}>
            Prompt
          </label>
          <TextArea
            id={textareaId}
            invalid={promptInvalid}
            onChange={(e) => {
              const nextVal = e.target.value;
              setQuestion(nextVal);
              if (promptInvalid && nextVal.trim().length > 0 && nextVal.trim().length <= 500) {
                setPromptInvalid(false);
              }
              if (selectedExample && nextVal !== selectedExample) {
                setSelectedExample(null);
              }
            }}
            onKeyDown={handleTextareaKeyDown}
            placeholder="e.g. What is the price of the Pro plan?"
            rows={4}
            shakeKey={invalidShakeKey}
            value={question}
          />
          <div className={styles.formFooter}>
            <span className={styles.hint}>Cmd/Ctrl + Enter to send · up to 500 characters</span>
            <div className={styles.actionsRow}>
              <SendStopButton
                disabled={!pending && !question.trim()}
                onSend={() => {
                  void submitQuestion(question);
                }}
                onStop={handleCancel}
                running={pending}
                submitForm={false}
              />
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
              <span className={styles.hint}>Examples unavailable.</span>
              <Button
                loading={examples.isFetching}
                onClick={() => {
                  void examples.refetch();
                }}
                variant="ghost"
              >
                Retry
              </Button>
            </div>
          )}
          {examples.isSuccess && exampleList.length > 0 && (
            <ChipGroup
              ariaLabel="Example prompts"
              bare
              className={styles.chipsWrap}
              items={exampleList.map((ex) => ({ id: ex, label: ex }))}
              onChange={handleExampleClick}
              value={selectedExample}
            />
          )}
        </div>
      </GlassCard>

      {pending && (
        <GlassCard aria-live="polite" className={styles.loaderCard} role="status" tint="violet">
          <div className={styles.loaderLeft}>
            <BrandMark animated decorative loading size={30} />
            <div>
              <div className={styles.loaderTitle}>Routing your prompt…</div>
              <div className={styles.loaderSub}>
                Checking semantic cache, slot guard, and model tiers.
              </div>
            </div>
          </div>
          <Button onClick={handleCancel} variant="ghost">
            Cancel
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
          title="Prompt failed"
        />
      )}

      {!pending && !record && error === null && !cancelled && (
        <EmptyState
          description="Send a prompt or pick an example to trace cache, guard, and routing."
          icon="✦"
          title="No trace yet"
        />
      )}

      {record && (
        <ErrorBoundary compact fallbackTitle="Trace unavailable" resetKey={record.response_id}>
          <DecisionTrace key={record.response_id} record={record} />
        </ErrorBoundary>
      )}
    </div>
  );
}
