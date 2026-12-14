import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Badge, Button } from "../../components";
import { useFeedback } from "../../lib/queries";
import type { GatewayRecord } from "../../lib/types";
import { useFocusTrap } from "../../lib/useFocusTrap";
import { useReducedMotion } from "../../lib/useMediaQuery";
import { computeFlipTransform } from "../../lib/viewTransitions";
import { DecisionTrace } from "../ask/DecisionTrace";
import styles from "./LogDrawer.module.css";

export interface LogDrawerProps {
  record: GatewayRecord | null;
  restoreFocusEl: HTMLElement | null;
  sourceRect?: DOMRect | null;
  transitionMode?: "view-transition" | "transform" | "instant";
  onClose: () => void;
}

export function LogDrawer({
  record,
  restoreFocusEl,
  sourceRect = null,
  transitionMode = "transform",
  onClose,
}: LogDrawerProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const feedback = useFeedback();
  const reducedMotion = useReducedMotion();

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

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!record || !panel || reducedMotion || transitionMode !== "transform") return;
    if (typeof panel.animate !== "function") return;
    const initialTransform = computeFlipTransform(sourceRect, panel);
    const anim = panel.animate(
      [
        { transform: initialTransform, opacity: 0.35 },
        { transform: "translate3d(0, 0, 0) scale(1)", opacity: 1 },
      ],
      { duration: 300, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
    );
    return () => {
      anim.cancel();
    };
  }, [record, reducedMotion, sourceRect, transitionMode]);

  useFocusTrap({
    active: record !== null,
    containerRef: panelRef,
    onEscape: onClose,
    restoreFocusEl,
  });

  if (!record) return null;

  const formattedTs = new Date(record.ts * 1000).toLocaleString();
  const drawerTint =
    record.model === "cache" ? "teal" : record.model === "small" ? "violet" : "indigo";

  const handleFeedback = (thumbsDown: boolean) => {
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

  return (
    <div
      className={styles.backdrop}
      data-testid="log-drawer-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        aria-labelledby={titleId}
        aria-modal="true"
        className={[styles.panel, styles[`tint-${drawerTint}`]].join(" ")}
        data-testid="log-drawer"
        data-tint={drawerTint}
        data-transition-mode={reducedMotion ? "instant" : transitionMode}
        ref={panelRef}
        role="dialog"
        tabIndex={-1}
      >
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
              {formattedTs} · ID {record.response_id}
            </span>
          </div>

          <Button aria-label="Close detail drawer" onClick={onClose} variant="ghost">
            Close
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
      </div>
    </div>
  );
}
