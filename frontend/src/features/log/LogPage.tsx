import { type UIEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  AuthErrorBanner,
  Badge,
  type BadgeTone,
  Chip,
  EmptyState,
  ErrorState,
  GlassCard,
  type GlassCardTint,
  HeadlineReveal,
  Skeleton,
} from "../../components";
import { isAuthError } from "../../lib/api";
import { formatUsd } from "../../lib/format";
import { useLog } from "../../lib/queries";
import type { GatewayRecord } from "../../lib/types";
import { useMediaQuery, useReducedMotion } from "../../lib/useMediaQuery";
import { runViewTransition } from "../../lib/viewTransitions";
import { LogDrawer } from "./LogDrawer";
import styles from "./LogPage.module.css";

type LogFilter = "all" | "hits" | "blocked" | "small" | "large" | "errors";

const VIRTUALIZE_THRESHOLD = 200;
const DESKTOP_ROW_HEIGHT = 64;
const MOBILE_ROW_HEIGHT = 148;
const OVERSCAN = 10;

const FILTERS: { key: LogFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "hits", label: "Hits" },
  { key: "blocked", label: "Blocked" },
  { key: "small", label: "Small" },
  { key: "large", label: "Large" },
  { key: "errors", label: "Errors" },
];

interface OrderedLogState {
  orderedIds: string[];
  byId: Record<string, GatewayRecord>;
  newIds: Record<string, true>;
  lastAddedCount: number;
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

function isBlockedRecord(row: GatewayRecord): boolean {
  return row.cache_reason === "blocked by slot guard";
}

function isErrorRecord(row: GatewayRecord): boolean {
  return (
    Boolean(row.error) ||
    row.finish_reason === "error" ||
    row.wrong_cache_hit === true ||
    row.correct === false
  );
}

function matchesFilter(row: GatewayRecord, filter: LogFilter): boolean {
  switch (filter) {
    case "all":
      return true;
    case "hits":
      return row.cache_hit;
    case "blocked":
      return isBlockedRecord(row);
    case "small":
      return row.model === "small";
    case "large":
      return row.model === "large";
    case "errors":
      return isErrorRecord(row);
  }
}

function formatCacheStatus(row: GatewayRecord): string {
  if (row.cache_hit) {
    if (typeof row.cache_similarity === "number") {
      return `Hit (${row.cache_similarity.toFixed(2)})`;
    }
    return "Hit";
  }
  if (isBlockedRecord(row)) return "Blocked";
  return row.cache_reason ?? "Miss";
}

function formatPHard(pHard: number | null | undefined): string {
  if (typeof pHard !== "number") return "—";
  return `${String(Math.round(pHard * 100))}%`;
}

function ResultIndicator({ row }: { row: GatewayRecord }) {
  if (row.error || row.finish_reason === "error") {
    return (
      <span className={styles.resultCell}>
        <svg
          aria-hidden="true"
          className={`${styles.resultIcon} ${styles.iconDanger}`}
          height="16"
          viewBox="0 0 16 16"
          width="16"
        >
          <circle cx="8" cy="8" fill="none" r="6.5" stroke="currentColor" strokeWidth="1.5" />
          <path d="M5.5 5.5l5 5m0-5l-5 5" stroke="currentColor" strokeWidth="1.5" />
        </svg>
        <span>Error</span>
      </span>
    );
  }
  if (row.wrong_cache_hit === true || row.correct === false) {
    return (
      <span className={styles.resultCell}>
        <svg
          aria-hidden="true"
          className={`${styles.resultIcon} ${styles.iconDanger}`}
          height="16"
          viewBox="0 0 16 16"
          width="16"
        >
          <path
            d="M8 2L14.5 13.5H1.5L8 2Z"
            fill="none"
            stroke="currentColor"
            strokeLinejoin="round"
            strokeWidth="1.5"
          />
          <path d="M8 6.5v3" stroke="currentColor" strokeWidth="1.5" />
          <circle cx="8" cy="11.5" fill="currentColor" r="0.8" />
        </svg>
        <span>{row.wrong_cache_hit ? "Wrong hit" : "Incorrect"}</span>
      </span>
    );
  }
  if (isBlockedRecord(row)) {
    return (
      <span className={styles.resultCell}>
        <svg
          aria-hidden="true"
          className={`${styles.resultIcon} ${styles.iconWarning}`}
          height="16"
          viewBox="0 0 16 16"
          width="16"
        >
          <path
            d="M8 1.5L13 3.5V7.5C13 11 10.8 13.3 8 14.5C5.2 13.3 3 11 3 7.5V3.5L8 1.5Z"
            fill="none"
            stroke="currentColor"
            strokeLinejoin="round"
            strokeWidth="1.5"
          />
        </svg>
        <span>Guarded</span>
      </span>
    );
  }
  if (row.correct === true || row.cache_hit) {
    return (
      <span className={styles.resultCell}>
        <svg
          aria-hidden="true"
          className={`${styles.resultIcon} ${styles.iconSuccess}`}
          height="16"
          viewBox="0 0 16 16"
          width="16"
        >
          <circle cx="8" cy="8" fill="none" r="6.5" stroke="currentColor" strokeWidth="1.5" />
          <path
            d="M5 8.2L7.1 10.3L11.2 6"
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="1.5"
          />
        </svg>
        <span>{row.correct === true ? "Correct" : "Served"}</span>
      </span>
    );
  }
  return (
    <span className={styles.resultCell}>
      <svg
        aria-hidden="true"
        className={`${styles.resultIcon} ${styles.iconMuted}`}
        height="16"
        viewBox="0 0 16 16"
        width="16"
      >
        <circle cx="8" cy="8" fill="currentColor" r="3" />
      </svg>
      <span>OK</span>
    </span>
  );
}

export function LogPage() {
  const log = useLog();
  const isDesktop = useMediaQuery("(min-width: 900px)");
  const reducedMotion = useReducedMotion();

  const [filter, setFilter] = useState<LogFilter>("all");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [restoreEl, setRestoreEl] = useState<HTMLElement | null>(null);
  const [sourceRect, setSourceRect] = useState<DOMRect | null>(null);
  const [transitionMode, setTransitionMode] = useState<"view-transition" | "transform" | "instant">(
    "transform",
  );
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(640);

  const [orderedState, setOrderedState] = useState<OrderedLogState>({
    orderedIds: [],
    byId: {},
    newIds: {},
    lastAddedCount: 0,
  });

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const rowBtnRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  useEffect(() => {
    const incoming = log.data;
    if (!incoming) return;

    if (incoming.length === 0) {
      setOrderedState({ orderedIds: [], byId: {}, newIds: {}, lastAddedCount: 0 });
      return;
    }

    setOrderedState((prev) => {
      const nextById: Record<string, GatewayRecord> = {};
      const incomingIds: string[] = [];
      for (const item of incoming) {
        nextById[item.response_id] = item;
        incomingIds.push(item.response_id);
      }

      if (prev.orderedIds.length === 0) {
        return {
          orderedIds: incomingIds,
          byId: nextById,
          newIds: {},
          lastAddedCount: 0,
        };
      }

      const brandNewIds = incomingIds.filter((id) => !(id in prev.byId));
      const keptExisting = prev.orderedIds.filter((id) => id in nextById);
      const nextNewIds: Record<string, true> = {};
      for (const id of brandNewIds) {
        nextNewIds[id] = true;
      }

      return {
        orderedIds: [...brandNewIds, ...keptExisting],
        byId: nextById,
        newIds: nextNewIds,
        lastAddedCount: brandNewIds.length,
      };
    });
  }, [log.data]);

  const rowHeight = isDesktop ? DESKTOP_ROW_HEIGHT : MOBILE_ROW_HEIGHT;

  useLayoutEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    if (orderedState.lastAddedCount > 0 && vp.scrollTop > 24) {
      vp.scrollTop += orderedState.lastAddedCount * rowHeight;
      setScrollTop(vp.scrollTop);
    }
  }, [orderedState.lastAddedCount, rowHeight]);

  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;

    const updateHeight = () => {
      if (vp.clientHeight > 0) {
        setViewportHeight(vp.clientHeight);
      }
    };
    updateHeight();

    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateHeight);
    observer.observe(vp);
    return () => {
      observer.disconnect();
    };
  }, []);

  const orderedRows = useMemo(
    () =>
      orderedState.orderedIds
        .map((id) => orderedState.byId[id])
        .filter((row): row is GatewayRecord => row !== undefined),
    [orderedState.orderedIds, orderedState.byId],
  );

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orderedRows.filter((row) => {
      if (!matchesFilter(row, filter)) return false;
      if (!q) return true;
      return (
        row.question.toLowerCase().includes(q) ||
        (row.answer?.toLowerCase().includes(q) ?? false) ||
        row.model.toLowerCase().includes(q) ||
        (row.cache_reason?.toLowerCase().includes(q) ?? false) ||
        row.response_id.toLowerCase().includes(q) ||
        (row.qid?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [filter, orderedRows, search]);

  const isVirtualized = filteredRows.length > VIRTUALIZE_THRESHOLD;
  const visibleCount = Math.max(1, Math.ceil(viewportHeight / rowHeight));
  const startIdx = isVirtualized ? Math.max(0, Math.floor(scrollTop / rowHeight) - OVERSCAN) : 0;
  const endIdx = isVirtualized
    ? Math.min(filteredRows.length, startIdx + visibleCount + OVERSCAN * 2)
    : filteredRows.length;

  const renderedRows = filteredRows.slice(startIdx, endIdx);
  const topSpacerHeight = isVirtualized ? startIdx * rowHeight : 0;
  const bottomSpacerHeight = isVirtualized
    ? Math.max(0, (filteredRows.length - endIdx) * rowHeight)
    : 0;

  const selectedRecord = selectedId ? (orderedState.byId[selectedId] ?? null) : null;

  const openRow = (row: GatewayRecord, focusTarget?: HTMLElement | null) => {
    const triggerEl = focusTarget ?? rowBtnRefs.current.get(row.response_id) ?? null;
    const rect = triggerEl?.getBoundingClientRect() ?? null;
    const res = runViewTransition(() => {
      setRestoreEl(triggerEl);
      setSourceRect(rect);
      setSelectedId(row.response_id);
    }, reducedMotion);
    setTransitionMode(res.mode);
  };

  const handleScroll = (event: UIEvent<HTMLDivElement>) => {
    setScrollTop(event.currentTarget.scrollTop);
  };

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <div className={styles.titleGroup}>
          <HeadlineReveal className={styles.headline}>Request Log</HeadlineReveal>
          <p className={styles.subhead} data-testid="log-count-summary">
            {orderedRows.length === 0
              ? "Recent gateway decisions"
              : isVirtualized
                ? `Showing ${String(renderedRows.length)} of ${String(filteredRows.length)} matching rows (virtualized)`
                : `${String(filteredRows.length)} of ${String(orderedRows.length)} requests shown`}
          </p>
          <div aria-live="polite" className="srOnly" data-testid="log-live-region" role="status">
            {orderedState.lastAddedCount > 0
              ? `${String(orderedState.lastAddedCount)} new gateway ${orderedState.lastAddedCount === 1 ? "request" : "requests"} added`
              : ""}
          </div>
        </div>
      </div>

      <section aria-label="Log filters" className={styles.controls}>
        <div className={styles.toolbar}>
          <div aria-label="Filter by outcome" className={styles.chips} role="group">
            {FILTERS.map((item) => {
              const count =
                item.key === "all"
                  ? orderedRows.length
                  : orderedRows.filter((r) => matchesFilter(r, item.key)).length;
              return (
                <Chip
                  key={item.key}
                  onClick={() => {
                    setFilter(item.key);
                  }}
                  selected={filter === item.key}
                >
                  {item.label} ({count})
                </Chip>
              );
            })}
          </div>

          <input
            aria-label="Search request log"
            className={styles.searchInput}
            onChange={(event) => {
              setSearch(event.target.value);
            }}
            placeholder="Search questions, answers, or IDs…"
            type="search"
            value={search}
          />
        </div>
      </section>

      {isAuthError(log.error) && <AuthErrorBanner error={log.error} />}

      {log.isError && !isAuthError(log.error) && orderedRows.length === 0 && (
        <ErrorState
          message={log.error instanceof Error ? log.error.message : "Could not load request log."}
          onRetry={() => {
            void log.refetch();
          }}
          title="Log unavailable"
        />
      )}

      {log.isError && !isAuthError(log.error) && orderedRows.length > 0 && (
        <ErrorState
          headingLevel="h2"
          message={
            log.error instanceof Error
              ? `${log.error.message} — keeping last received entries.`
              : "Refresh failed — keeping last received entries."
          }
          onRetry={() => {
            void log.refetch();
          }}
          retryLabel={log.isFetching ? "Retrying…" : "Retry"}
          title="Refresh paused"
        />
      )}

      {log.isPending && orderedRows.length === 0 && (
        <GlassCard data-testid="log-skeleton" tint="indigo">
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
            <Skeleton height="2.75rem" variant="rect" />
            <Skeleton height="2.75rem" variant="rect" />
            <Skeleton height="2.75rem" variant="rect" />
          </div>
        </GlassCard>
      )}

      {!log.isPending && !log.isError && orderedRows.length === 0 && (
        <EmptyState
          description="Send a prompt in Ask or run Replay 300 from Overview to inspect request traces."
          title="No requests logged yet"
        />
      )}

      {orderedRows.length > 0 && filteredRows.length === 0 && (
        <EmptyState
          description="No requests match your current filter and search query."
          title="No matching rows"
        />
      )}

      {filteredRows.length > 0 && (
        <div
          className={isVirtualized ? styles.virtualViewport : undefined}
          data-testid="log-list-container"
          data-total-count={String(filteredRows.length)}
          data-virtualized={isVirtualized ? "true" : "false"}
          onScroll={isVirtualized ? handleScroll : undefined}
          ref={viewportRef}
        >
          {isDesktop ? (
            <GlassCard className={styles.listCard} tint="indigo">
              <div className={styles.tableWrap}>
                <table aria-label="Gateway request log" className={styles.table}>
                  <thead>
                    <tr>
                      <th scope="col">Question</th>
                      <th scope="col">Tier</th>
                      <th scope="col">P(hard)</th>
                      <th scope="col">Cache</th>
                      <th scope="col">Cost</th>
                      <th scope="col">Latency</th>
                      <th scope="col">Result</th>
                    </tr>
                  </thead>
                  <tbody>
                    {topSpacerHeight > 0 && (
                      <tr aria-hidden="true">
                        <td
                          className={styles.spacerCell}
                          colSpan={7}
                          style={{ height: topSpacerHeight }}
                        />
                      </tr>
                    )}

                    {renderedRows.map((row) => {
                      const isNew = Boolean(orderedState.newIds[row.response_id]);
                      return (
                        <tr
                          className={[styles.row, isNew ? styles.newRow : ""]
                            .filter(Boolean)
                            .join(" ")}
                          data-testid={`log-row-${row.response_id}`}
                          key={row.response_id}
                          onClick={() => {
                            openRow(row);
                          }}
                        >
                          <td>
                            <button
                              className={styles.rowTrigger}
                              data-testid={`log-trigger-${row.response_id}`}
                              onClick={(event) => {
                                event.stopPropagation();
                                openRow(row, event.currentTarget);
                              }}
                              ref={(el) => {
                                if (el) {
                                  rowBtnRefs.current.set(row.response_id, el);
                                } else {
                                  rowBtnRefs.current.delete(row.response_id);
                                }
                              }}
                              type="button"
                            >
                              <span className={styles.questionText}>{row.question}</span>
                              <span className={styles.rowSub}>{row.response_id}</span>
                            </button>
                          </td>
                          <td>
                            <Badge tone={tierBadgeTone(row.model)}>{row.model}</Badge>
                          </td>
                          <td className={styles.monoCell}>{formatPHard(row.p_hard)}</td>
                          <td className={styles.monoCell}>{formatCacheStatus(row)}</td>
                          <td className={styles.monoCell}>{formatUsd(row.cost_usd)}</td>
                          <td className={styles.monoCell}>{Math.round(row.latency_ms)} ms</td>
                          <td>
                            <ResultIndicator row={row} />
                          </td>
                        </tr>
                      );
                    })}

                    {bottomSpacerHeight > 0 && (
                      <tr aria-hidden="true">
                        <td
                          className={styles.spacerCell}
                          colSpan={7}
                          style={{ height: bottomSpacerHeight }}
                        />
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </GlassCard>
          ) : (
            <ul aria-label="Gateway request log" className={styles.mobileList}>
              {topSpacerHeight > 0 && <li aria-hidden="true" style={{ height: topSpacerHeight }} />}

              {renderedRows.map((row) => {
                const isNew = Boolean(orderedState.newIds[row.response_id]);
                return (
                  <li
                    className={isNew ? styles.newRow : undefined}
                    data-testid={`log-row-${row.response_id}`}
                    key={row.response_id}
                  >
                    <GlassCard className={styles.mobileCard} tint={tierTint(row.model)}>
                      <button
                        className={styles.mobileTrigger}
                        data-testid={`log-trigger-${row.response_id}`}
                        onClick={(event) => {
                          openRow(row, event.currentTarget);
                        }}
                        ref={(el) => {
                          if (el) {
                            rowBtnRefs.current.set(row.response_id, el);
                          } else {
                            rowBtnRefs.current.delete(row.response_id);
                          }
                        }}
                        type="button"
                      >
                        <div className={styles.mobileTop}>
                          <Badge tone={tierBadgeTone(row.model)}>{row.model}</Badge>
                          <ResultIndicator row={row} />
                        </div>

                        <span className={styles.questionText}>{row.question}</span>

                        <div className={styles.mobileStats}>
                          <span>P(hard) {formatPHard(row.p_hard)}</span>
                          <span>Cache: {formatCacheStatus(row)}</span>
                          <span>{formatUsd(row.cost_usd)}</span>
                          <span>{Math.round(row.latency_ms)} ms</span>
                        </div>
                      </button>
                    </GlassCard>
                  </li>
                );
              })}

              {bottomSpacerHeight > 0 && (
                <li aria-hidden="true" style={{ height: bottomSpacerHeight }} />
              )}
            </ul>
          )}
        </div>
      )}

      <LogDrawer
        onClose={() => {
          runViewTransition(() => {
            setSelectedId(null);
          }, reducedMotion);
        }}
        record={selectedRecord}
        restoreFocusEl={restoreEl}
        sourceRect={sourceRect}
        transitionMode={transitionMode}
      />
    </div>
  );
}
