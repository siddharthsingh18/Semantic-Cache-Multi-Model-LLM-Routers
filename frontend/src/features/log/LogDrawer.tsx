import { type KeyboardEvent, useId, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Badge, type BadgeTone, BottomSheet, Button, ErrorBoundary } from "../../components";
import type { GatewayRecord } from "../../lib/types";
import { useFocusTrap } from "../../lib/useFocusTrap";
import { useMediaQuery } from "../../lib/useMediaQuery";
import { useTransition } from "../../lib/useTransition";
import { DecisionTrace } from "../ask/DecisionTrace";
import styles from "./LogPage.module.css";
import { logRecordTint } from "./logTint";

function drawerBadgeTone(record: GatewayRecord): BadgeTone {
  if (record.cache_reason === "blocked by slot guard") return "warning";
  if (record.cache_hit || record.model === "cache") return "cache";
  if (record.model === "large" || record.model.includes("70b")) return "large";
  if (record.model === "small") return "small";
  return "neutral";
}

export interface CardOriginRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface LogDrawerProps {
  record: GatewayRecord | null;
  originRect?: CardOriginRect | null;
  usedViewTransition?: boolean;
  onClose: () => void;
}

const FLIP_DURATION_MS = 300;
const FADE_DURATION_MS = 150;
const MOTION_EASING = "cubic-bezier(0.22, 1, 0.36, 1)";

export function LogDrawer({
  record,
  originRect = null,
  usedViewTransition = false,
  onClose,
}: LogDrawerProps) {
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const { getSharedStyles, reducedMotion } = useTransition();
  const isMobileSheet = useMediaQuery("(max-width: 899px)", false);

  useFocusTrap(drawerRef, Boolean(record) && !isMobileSheet, {
    initialFocusRef: closeRef,
    onClose,
    restoreFocus: false,
  });

  useLayoutEffect(() => {
    if (!record || isMobileSheet) return;
    const panel = drawerRef.current;
    if (!panel || typeof panel.animate !== "function") return;
    if (usedViewTransition && !reducedMotion) return;

    if (reducedMotion) {
      const anim = panel.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: FADE_DURATION_MS,
        easing: MOTION_EASING,
      });
      return () => {
        anim.cancel();
      };
    }

    const dest = panel.getBoundingClientRect();
    if (originRect && dest.width > 0 && dest.height > 0) {
      const originCx = originRect.left + originRect.width * 0.5;
      const originCy = originRect.top + originRect.height * 0.5;
      const destCx = dest.left + dest.width * 0.5;
      const destCy = dest.top + dest.height * 0.5;
      const dx = originCx - destCx;
      const dy = originCy - destCy;
      const sx = Math.max(0.2, Math.min(1, originRect.width / dest.width));
      const sy = Math.max(0.15, Math.min(1, originRect.height / dest.height));

      const anim = panel.animate(
        [
          {
            transform: `translate3d(${String(dx)}px, ${String(dy)}px, 0) scale(${String(sx)}, ${String(sy)})`,
            opacity: 0.35,
          },
          {
            transform: "translate3d(0, 0, 0) scale(1, 1)",
            opacity: 1,
          },
        ],
        {
          duration: FLIP_DURATION_MS,
          easing: MOTION_EASING,
        },
      );
      return () => {
        anim.cancel();
      };
    }

    const anim = panel.animate(
      [
        { opacity: 0, transform: "translate3d(24px, 0, 0)" },
        { opacity: 1, transform: "translate3d(0, 0, 0)" },
      ],
      {
        duration: FLIP_DURATION_MS,
        easing: MOTION_EASING,
      },
    );
    return () => {
      anim.cancel();
    };
  }, [record, originRect, reducedMotion, usedViewTransition, isMobileSheet]);

  if (!record) {
    return null;
  }

  const handleDialogKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
    }
  };

  const shared = getSharedStyles("request-detail", true);
  const tint = logRecordTint(record);

  const innerContent = (
    <>
      <div className={styles.drawerHeader}>
        <div className={styles.drawerHeaderMeta}>
          <h2 className={styles.drawerTitle} id={titleId}>
            Request detail
          </h2>
          <span style={{ display: "inline-flex", ...shared?.glow }}>
            <Badge tone={drawerBadgeTone(record)}>
              {record.cache_reason === "blocked by slot guard"
                ? "Blocked"
                : record.cache_hit || record.model === "cache"
                  ? "Cache hit"
                  : record.model}
            </Badge>
          </span>
        </div>
        <Button aria-label="Close detail drawer" onClick={onClose} ref={closeRef} variant="icon">
          ✕
        </Button>
      </div>

      <p className={styles.drawerQuestion} style={shared?.title}>
        &ldquo;{record.question}&rdquo;
      </p>
      <span className={styles.mono}>
        id: {record.response_id} · tenant: {record.tenant_id}
      </span>

      <ErrorBoundary compact fallbackTitle="Trace unavailable" resetKey={record.response_id}>
        <DecisionTrace key={record.response_id} record={record} />
      </ErrorBoundary>

      <details className={styles.jsonDetails}>
        <summary className={styles.jsonSummary}>Raw JSON payload</summary>
        <pre className={styles.jsonPre}>{JSON.stringify(record, null, 2)}</pre>
      </details>
    </>
  );

  if (isMobileSheet) {
    return (
      <BottomSheet
        ariaLabelledBy={titleId}
        cardStyle={shared?.card}
        dataTestId="log-bottom-sheet"
        initialFocusRef={closeRef}
        onClose={onClose}
        open
        tint={tint}
      >
        {innerContent}
      </BottomSheet>
    );
  }

  const drawerTree = (
    <div
      className={styles.backdrop}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        aria-labelledby={titleId}
        aria-modal="true"
        className={styles.drawer}
        data-tint={tint}
        onKeyDown={handleDialogKeyDown}
        ref={drawerRef}
        role="dialog"
        style={shared?.card}
        tabIndex={-1}
      >
        {innerContent}
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(drawerTree, document.body) : drawerTree;
}
