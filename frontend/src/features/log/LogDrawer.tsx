import { useEffect, useId, useRef, useState } from "react";
import { Badge, BottomSheet, Button, PrismIcon } from "../../components";
import { useFeedback } from "../../lib/routeQueries";
import type { GatewayRecord } from "../../lib/types";
import { DecisionTrace } from "../ask/DecisionTrace";
import styles from "./LogDrawer.module.css";

export interface LogDrawerProps {
  record: GatewayRecord | null;
  restoreFocusEl: HTMLElement | null;
  sourceRect?: DOMRect | null;
  transitionMode?: "view-transition" | "transform" | "instant";
  docked?: boolean;
  className?: string;
  onClose: () => void;
}

export function LogDrawer({
  record,
  restoreFocusEl,
  sourceRect = null,
  transitionMode = "transform",
  docked = false,
  className,
  onClose,
}: LogDrawerProps) {
  const titleId = useId();
  const dockedRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);
  const feedback = useFeedback();

  const [rawOpen, setRawOpen] = useState(false);
  const [feedbackSent, setFeedbackSent] = useState<"up" | "down" | null>(null);
  const [feedbackQuarantined, setFeedbackQuarantined] = useState(false);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);

  useEffect(() => {
    setRawOpen(false);
    setFeedbackSent(null);
    setFeedbackQuarantined(false);
    setFeedbackError(null);
  }, [record?.response_id]);

  useEffect(() => {
    if (!docked) {
      wasOpenRef.current = record !== null;
      return;
    }

    const isOpen = record !== null;
    if (!isOpen && wasOpenRef.current && restoreFocusEl) {
      restoreFocusEl.focus();
    }
    wasOpenRef.current = isOpen;

    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [docked, record, restoreFocusEl, onClose]);

  const drawerTint =
    record?.model === "cache" ? "teal" : record?.model === "small" ? "violet" : "indigo";

  const handleFeedback = (thumbsDown: boolean) => {
    if (!record) return;
    setFeedbackError(null);
    feedback.mutate(
      {
        response_id: record.response_id,
        thumbs_down: thumbsDown,
        rating: thumbsDown ? "down" : "up",
        cache_entry_id: record.cache_entry_id ?? undefined,
      },
      {
        onSuccess: (res) => {
          setFeedbackSent(thumbsDown ? "down" : "up");
          setFeedbackQuarantined(res.quarantined);
        },
        onError: (err) => {
          setFeedbackError(err instanceof Error ? err.message : "Could not send feedback.");
        },
      },
    );
  };

  const innerContent = record && (
    <>
      <header className={styles.header}>
        <div className={styles.titleBlock}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-2)" }}>
            <Badge
              tone={
                record.model === "cache"
                  ? "cache"
                  : record.model === "small"
                    ? "small"
                    : record.model === "large"
                      ? "large"
                      : "neutral"
              }
            >
              {record.model}
            </Badge>
            {record.qid && <Badge tone="neutral">{record.qid}</Badge>}
          </div>
          <h2 className={styles.title} id={titleId}>
            {record.question}
          </h2>
          <span className={styles.meta}>
            {new Date(record.ts * 1000).toLocaleString()} · ID {record.response_id}
          </span>
        </div>

        <Button aria-label="Close detail drawer" onClick={onClose} variant="ghost">
          <PrismIcon interactive name="close" size={15} />
          <span>Close</span>
        </Button>
      </header>

      <div className={styles.body}>
        <DecisionTrace
          feedbackError={feedbackError}
          feedbackPending={feedback.isPending}
          feedbackQuarantined={feedbackQuarantined}
          feedbackSent={feedbackSent}
          onFeedback={handleFeedback}
          record={record}
        />

        <section aria-label="Raw JSON payload" className={styles.rawSection}>
          <button
            aria-expanded={rawOpen}
            className={styles.rawToggle}
            onClick={() => {
              setRawOpen((prev) => !prev);
            }}
            type="button"
          >
            <span>Raw JSON payload</span>
            <span>{rawOpen ? "Hide" : "Show"}</span>
          </button>

          {rawOpen && (
            <pre className={styles.rawPre} data-testid="drawer-raw-json">
              <code>{JSON.stringify(record, null, 2)}</code>
            </pre>
          )}
        </section>
      </div>
    </>
  );

  if (docked) {
    if (!record) return null;
    return (
      <aside
        aria-labelledby={titleId}
        className={[styles.dockedPanel, styles[`dockTint-${drawerTint}`], className ?? ""]
          .filter(Boolean)
          .join(" ")}
        data-testid="log-drawer"
        data-tint={drawerTint}
        data-transition-mode={transitionMode}
        ref={dockedRef}
      >
        {innerContent}
      </aside>
    );
  }

  return (
    <BottomSheet
      ariaLabelledBy={titleId}
      backdropTestId="log-drawer-backdrop"
      desktopVariant="drawer"
      initialSnap="half"
      onClose={onClose}
      open={record !== null}
      restoreFocusEl={restoreFocusEl}
      sourceRect={sourceRect}
      testId="log-drawer"
      tint={drawerTint}
      transitionMode={transitionMode}
    >
      {innerContent}
    </BottomSheet>
  );
}
