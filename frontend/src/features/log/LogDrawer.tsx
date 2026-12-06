import { type KeyboardEvent, useEffect, useId, useRef } from "react";
import { Button } from "../../components";
import type { GatewayRecord } from "../../lib/types";
import { DecisionTrace } from "../ask/DecisionTrace";
import styles from "./LogPage.module.css";

export interface LogDrawerProps {
  record: GatewayRecord | null;
  onClose: () => void;
}

export function LogDrawer({ record, onClose }: LogDrawerProps) {
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!record) return;
    closeRef.current?.focus();

    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [record, onClose]);

  if (!record) {
    return null;
  }

  const handleDialogKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
    }
  };

  return (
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
        onKeyDown={handleDialogKeyDown}
        role="dialog"
      >
        <div className={styles.drawerHeader}>
          <h2 className={styles.drawerTitle} id={titleId}>
            Request detail
          </h2>
          <Button aria-label="Close detail drawer" onClick={onClose} ref={closeRef} variant="icon">
            ✕
          </Button>
        </div>

        <p className={styles.drawerQuestion}>&ldquo;{record.question}&rdquo;</p>
        <span className={styles.mono}>
          id: {record.response_id} · tenant: {record.tenant_id}
        </span>

        <DecisionTrace key={record.response_id} record={record} />

        <details className={styles.jsonDetails}>
          <summary className={styles.jsonSummary}>Raw JSON payload</summary>
          <pre className={styles.jsonPre}>{JSON.stringify(record, null, 2)}</pre>
        </details>
      </div>
    </div>
  );
}
