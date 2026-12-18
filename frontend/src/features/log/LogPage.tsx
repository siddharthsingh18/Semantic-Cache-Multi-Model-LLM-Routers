import {
  type KeyboardEvent,
  type UIEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  AuthErrorBanner,
  Badge,
  type BadgeTone,
  BrandMark,
  Button,
  ChipGroup,
  EmptyState,
  ErrorState,
  GlassCard,
  type GlassCardTint,
  HeadlineReveal,
  PrismIcon,
  Skeleton,
} from "../../components";
import { isAuthError } from "../../lib/api";
import { formatDurationMs, formatUsd } from "../../lib/format";
import { useGatewayConfig } from "../../lib/queries";
import { useLog } from "../../lib/routeQueries";
import type { GatewayRecord } from "../../lib/types";
import { useMediaQuery } from "../../lib/useMediaQuery";
import { useTransition } from "../../lib/useTransition";
import { LogDrawer } from "./LogDrawer";
import styles from "./LogPage.module.css";

type LogFilter = string;

const VIRTUALIZE_THRESHOLD = 200;
const DESKTOP_ROW_HEIGHT = 64;
const MOBILE_ROW_HEIGHT = 148;
const OVERSCAN = 10;

const DEFAULT_TIER_FILTERS: { key: string; label: string }[] = [
  { key: "small", label: "Small" },
  { key: "large", label: "Large" },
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
    case "errors":
      return isErrorRecord(row);
    default:
      return row.model === filter;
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
  if (row.cache_reason === "below threshold") return "Miss (<thresh)";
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
        <PrismIcon className={`${styles.resultIcon} ${styles.iconDanger}`} name="error" size={16} />
        <span>Error</span>
      </span>
    );
  }
  if (row.wrong_cache_hit === true || row.correct === false) {
    return (
      <span className={styles.resultCell}>
        <PrismIcon className={`${styles.resultIcon} ${styles.iconDanger}`} name="error" size={16} />
        <span>{row.wrong_cache_hit ? "Wrong hit" : "Incorrect"}</span>
      </span>
    );
  }
  if (isBlockedRecord(row)) {
    return (
      <span className={styles.resultCell}>
        <PrismIcon
          className={`${styles.resultIcon} ${styles.iconWarning}`}
          name="guard"
          size={16}
        />
        <span>Guarded</span>
      </span>
    );
  }
  if (row.correct === true || row.cache_hit) {
    return (
      <span className={styles.resultCell}>
        <PrismIcon
          className={`${styles.resultIcon} ${styles.iconSuccess}`}
          name="success"
          size={16}
        />
        <span>{row.correct === true ? "Correct" : "Served"}</span>
      </span>
    );
  }
  return (
    <span className={styles.resultCell}>
      <PrismIcon className={`${styles.resultIcon} ${styles.iconMuted}`} name="model" size={16} />
      <span>OK</span>
    </span>
  );
}

export function LogPage() {
  const log = useLog();
  const config = useGatewayConfig();
  const filters = useMemo(() => {
    const tierEntries =
      config.data?.tiers && config.data.tiers.length > 0
        ? config.data.tiers.map((t) => ({ key: t.key, label: t.label }))
        : DEFAULT_TIER_FILTERS;
    return [
      { key: "all", label: "All" },
      { key: "hits", label: "Hits" },
      { key: "blocked", label: "Blocked" },
      ...tierEntries,
      { key: "errors", label: "Errors" },
    ];
  }, [config.data?.tiers]);
  const isDesktop = useMediaQuery("(min-width: 900px)");
  const { startTransition, reducedMotion } = useTransition();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();

  const urlFilter = searchParams.get("filter") ?? "all";
  const [filter, setFilterState] = useState<LogFilter>(urlFilter);
  useEffect(() => {
    setFilterState(urlFilter);
  }, [urlFilter]);
  const setFilter = (next: LogFilter) => {
    setFilterState(next);
    setSearchParams(
      (prev) => {
        const updated = new URLSearchParams(prev);
        if (next === "all") updated.delete("filter");
        else updated.set("filter", next);
        return updated;
      },
      { replace: true },
    );
  };
  const [search, setSearch] = useState("");
  const selectedId = searchParams.get("row");
  const [sharedRowId, setSharedRowId] = useState<string | null>(selectedId);
  const openedViaHistoryRef = useRef(false);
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
  const [exitingRows, setExitingRows] = useState<Array<GatewayRecord>>([]);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const rowBtnRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const rowElMapRef = useRef<Map<string, HTMLElement>>(new Map());
  const rowPositionsRef = useRef<Map<string, number>>(new Map());
  const hoveredRowIdRef = useRef<string | null>(null);
  const pendingIncomingRef = useRef<GatewayRecord[] | null>(null);
  const exitTimerRef = useRef<number | null>(null);

  const commitLogBatch = (incoming: GatewayRecord[]) => {
    if (incoming.length === 0) {
      setExitingRows([]);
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

      const removed: GatewayRecord[] = [];
      for (const oldId of prev.orderedIds) {
        if (!(oldId in nextById) && prev.byId[oldId] && removed.length < 6) {
          removed.push(prev.byId[oldId]);
        }
      }
      if (removed.length > 0 && prev.orderedIds.length < 160) {
        setExitingRows(removed);
        if (exitTimerRef.current !== null) window.clearTimeout(exitTimerRef.current);
        exitTimerRef.current = window.setTimeout(() => {
          setExitingRows([]);
          exitTimerRef.current = null;
        }, 190);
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
  };

  useEffect(() => {
    const incoming = log.data;
    if (!incoming) return;
    if (
      hoveredRowIdRef.current !== null &&
      orderedState.orderedIds.includes(hoveredRowIdRef.current)
    ) {
      pendingIncomingRef.current = incoming;
      return;
    }
    pendingIncomingRef.current = null;
    commitLogBatch(incoming);
    // Intentionally triggered only by incoming log payload updates; hover release flushes pending batch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [log.data]);

  useEffect(() => {
    return () => {
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
      }
    };
  }, []);

  const handleRowHoverStart = (rowId: string) => {
    hoveredRowIdRef.current = rowId;
  };

  const handleRowHoverEnd = (rowId: string) => {
    if (hoveredRowIdRef.current !== rowId) return;
    hoveredRowIdRef.current = null;
    const queued = pendingIncomingRef.current;
    if (queued) {
      pendingIncomingRef.current = null;
      commitLogBatch(queued);
    }
  };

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

  useLayoutEffect(() => {
    if (reducedMotion || isVirtualized) {
      rowPositionsRef.current.clear();
      return;
    }
    const nextPos = new Map<string, number>();
    let animatedCount = 0;
    for (const [id, el] of rowElMapRef.current.entries()) {
      const top = el.getBoundingClientRect().top;
      nextPos.set(id, top);
      const prevTop = rowPositionsRef.current.get(id);
      if (
        prevTop !== undefined &&
        !orderedState.newIds[id] &&
        animatedCount < 16 &&
        typeof el.animate === "function"
      ) {
        const dy = prevTop - top;
        if (Math.abs(dy) >= 2 && Math.abs(dy) <= 400) {
          animatedCount += 1;
          el.animate(
            [
              { transform: `translate3d(0, ${dy.toFixed(1)}px, 0)` },
              { transform: "translate3d(0, 0, 0)" },
            ],
            { duration: 300, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
          );
        }
      }
    }
    rowPositionsRef.current = nextPos;
  }, [orderedState.orderedIds, orderedState.newIds, reducedMotion, isVirtualized]);
  const visibleCount = Math.max(1, Math.ceil(viewportHeight / rowHeight));
  const startIdx = isVirtualized ? Math.max(0, Math.floor(scrollTop / rowHeight) - OVERSCAN) : 0;
  const endIdx = isVirtualized
    ? Math.min(filteredRows.length, startIdx + visibleCount + OVERSCAN * 2)
    : filteredRows.length;

  const renderedRows = filteredRows.slice(startIdx, endIdx);
  const totalTrackHeight = filteredRows.length * rowHeight;
  const topTransformPx = isVirtualized ? startIdx * rowHeight : 0;

  const selectedRecord = selectedId ? (orderedState.byId[selectedId] ?? null) : null;

  const openRow = (row: GatewayRecord, focusTarget?: HTMLElement | null) => {
    const triggerEl = focusTarget ?? rowBtnRefs.current.get(row.response_id) ?? null;
    const rect = triggerEl?.getBoundingClientRect() ?? null;
    setRestoreEl(triggerEl);
    setSourceRect(rect);
    if (!reducedMotion) {
      try {
        flushSync(() => {
          setSharedRowId(row.response_id);
        });
      } catch {
        setSharedRowId(row.response_id);
      }
    }
    const res = startTransition(() => {
      openedViaHistoryRef.current = true;
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.set("row", row.response_id);
        return next;
      });
    });
    setTransitionMode(res.mode);
  };

  const closeRow = () => {
    startTransition(() => {
      if (openedViaHistoryRef.current) {
        openedViaHistoryRef.current = false;
        navigate(-1);
      } else {
        setSearchParams(
          (prev) => {
            const next = new URLSearchParams(prev);
            next.delete("row");
            return next;
          },
          { replace: true },
        );
      }
    });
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
              ? "Recent cache lookups, guard blocks, and model calls"
              : isVirtualized
                ? `Showing ${String(renderedRows.length)} of ${String(filteredRows.length)} matching requests (virtualized)`
                : `${String(filteredRows.length)} of ${String(orderedRows.length)} routed requests shown`}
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
          <div className={styles.filterGroup}>
            <span aria-hidden="true" className={styles.filterIcon}>
              <PrismIcon name="filter" size={15} />
            </span>
            <ChipGroup
              ariaLabel="Filter by outcome"
              className={styles.chips}
              onChange={setFilter}
              options={filters.map((item) => ({
                value: item.key,
                label: item.label,
                count:
                  item.key === "all"
                    ? orderedRows.length
                    : orderedRows.filter((r) => matchesFilter(r, item.key)).length,
              }))}
              value={filter}
            />
          </div>

          <div className={styles.searchWrap}>
            <span aria-hidden="true" className={styles.searchIcon}>
              <PrismIcon name="search" size={16} />
            </span>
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
              ? `${log.error.message} — showing cached entries.`
              : "Could not refresh — keeping cached rows."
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
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "var(--space-3)",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)" }}>
                <BrandMark label="Loading request log" size={24} />
                <Skeleton height="1rem" width="11rem" />
              </div>
              <Skeleton height="2.5rem" width="14rem" />
            </div>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "3fr 1fr 1fr 1fr 1fr",
                gap: "var(--space-3)",
                paddingBottom: "var(--space-2)",
                borderBottom: "1px solid var(--color-border-glass)",
              }}
            >
              <Skeleton height="0.75rem" width="5rem" />
              <Skeleton height="0.75rem" width="3rem" />
              <Skeleton height="0.75rem" width="3.5rem" />
              <Skeleton height="0.75rem" width="3.5rem" />
              <Skeleton height="0.75rem" width="4rem" />
            </div>
            {Array.from({ length: 6 }, (_, idx) => (
              <div
                key={idx}
                style={{
                  display: "grid",
                  gridTemplateColumns: "3fr 1fr 1fr 1fr 1fr",
                  gap: "var(--space-3)",
                  alignItems: "center",
                }}
              >
                <Skeleton height="1.5rem" variant="rect" />
                <Skeleton height="1.25rem" width="3.25rem" />
                <Skeleton height="1.25rem" width="3.5rem" />
                <Skeleton height="1.25rem" width="3rem" />
                <Skeleton height="1.25rem" width="4rem" />
              </div>
            ))}
          </div>
        </GlassCard>
      )}

      {!log.isPending && !log.isError && orderedRows.length === 0 && (
        <EmptyState
          description="Send a prompt on Ask or run Replay 300 from Overview to inspect traces."
          illustration="no-log-rows"
          title="No requests logged yet"
        />
      )}

      {orderedRows.length > 0 && filteredRows.length === 0 && (
        <EmptyState
          action={
            <Button
              onClick={() => {
                setFilter("all");
                setSearch("");
              }}
              variant="ghost"
            >
              Clear filters
            </Button>
          }
          description="Clear the active filter or search query to show rows."
          illustration="no-log-rows"
          title="No matching rows"
        />
      )}

      {filteredRows.length > 0 && (
        <div
          className={[styles.logWorkspace, isDesktop && selectedRecord ? styles.logSplit : ""]
            .filter(Boolean)
            .join(" ")}
        >
          <div
            className={[
              styles.logTableCol,
              isDesktop || isVirtualized ? styles.virtualViewport : "",
            ]
              .filter(Boolean)
              .join(" ")}
            data-testid="log-list-container"
            data-total-count={String(filteredRows.length)}
            data-virtualized={isVirtualized ? "true" : "false"}
            onScroll={isVirtualized ? handleScroll : undefined}
            ref={viewportRef}
          >
            {isDesktop ? (
              <GlassCard className={styles.listCard} tint="indigo">
                <div
                  className={styles.tableWrap}
                  style={isVirtualized ? { minHeight: totalTrackHeight + 48 } : undefined}
                >
                  <table
                    aria-label="Gateway request log"
                    className={styles.table}
                    onKeyDown={(event: KeyboardEvent<HTMLTableElement>) => {
                      if (
                        event.key !== "ArrowDown" &&
                        event.key !== "ArrowUp" &&
                        event.key !== "Home" &&
                        event.key !== "End"
                      ) {
                        return;
                      }
                      const activeTrigger = (event.target as HTMLElement | null)?.closest(
                        "[data-testid^='log-trigger-']",
                      );
                      const activeId = activeTrigger
                        ?.getAttribute("data-testid")
                        ?.replace("log-trigger-", "");
                      const curIdx = activeId
                        ? renderedRows.findIndex((r) => r.response_id === activeId)
                        : -1;
                      if (curIdx === -1 || renderedRows.length === 0) return;
                      let nextIdx = curIdx;
                      if (event.key === "ArrowDown") {
                        nextIdx = Math.min(renderedRows.length - 1, curIdx + 1);
                      } else if (event.key === "ArrowUp") {
                        nextIdx = Math.max(0, curIdx - 1);
                      } else if (event.key === "Home") {
                        nextIdx = 0;
                      } else if (event.key === "End") {
                        nextIdx = renderedRows.length - 1;
                      }
                      if (nextIdx === curIdx) return;
                      const nextRow = renderedRows[nextIdx];
                      const nextBtn = nextRow ? rowBtnRefs.current.get(nextRow.response_id) : null;
                      if (nextBtn) {
                        event.preventDefault();
                        nextBtn.focus();
                      }
                    }}
                  >
                    <thead>
                      <tr>
                        <th scope="col">Question</th>
                        <th scope="col">Tier</th>
                        <th className={styles.numCol} scope="col">
                          P(hard)
                        </th>
                        <th scope="col">Cache</th>
                        <th className={styles.numCol} scope="col">
                          Cost
                        </th>
                        <th className={styles.numCol} scope="col">
                          Latency
                        </th>
                        <th scope="col">Result</th>
                      </tr>
                    </thead>
                    <tbody
                      style={
                        isVirtualized
                          ? { transform: `translate3d(0, ${String(topTransformPx)}px, 0)` }
                          : undefined
                      }
                    >
                      {renderedRows.map((row) => {
                        const isNew = Boolean(orderedState.newIds[row.response_id]);
                        const isSelected = selectedId === row.response_id;
                        const isSharedRow =
                          !reducedMotion && sharedRowId === row.response_id && selectedId === null;
                        return (
                          <tr
                            className={[
                              styles.row,
                              isNew ? styles.newRow : "",
                              isSelected ? styles.rowSelected : "",
                            ]
                              .filter(Boolean)
                              .join(" ")}
                            data-selected={isSelected ? "true" : undefined}
                            data-testid={`log-row-${row.response_id}`}
                            key={row.response_id}
                            onBlur={() => {
                              handleRowHoverEnd(row.response_id);
                            }}
                            onClick={() => {
                              openRow(row);
                            }}
                            onFocus={() => {
                              handleRowHoverStart(row.response_id);
                            }}
                            onMouseEnter={() => {
                              handleRowHoverStart(row.response_id);
                            }}
                            onMouseLeave={() => {
                              handleRowHoverEnd(row.response_id);
                            }}
                            ref={(el) => {
                              if (el) rowElMapRef.current.set(row.response_id, el);
                              else rowElMapRef.current.delete(row.response_id);
                            }}
                            style={
                              isSharedRow ? { viewTransitionName: "detail-expand-card" } : undefined
                            }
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
                                <span
                                  className={styles.questionText}
                                  style={
                                    isSharedRow
                                      ? { viewTransitionName: "detail-expand-title" }
                                      : undefined
                                  }
                                >
                                  {row.question}
                                </span>
                                <span className={styles.rowSub} title={row.response_id}>
                                  {row.response_id.length > 14
                                    ? `ID ${row.response_id.slice(0, 8)}…`
                                    : row.response_id}
                                </span>
                              </button>
                            </td>
                            <td>
                              <Badge tone={tierBadgeTone(row.model)}>{row.model}</Badge>
                            </td>
                            <td className={`${styles.monoCell} ${styles.numCol}`}>
                              {formatPHard(row.p_hard)}
                            </td>
                            <td className={styles.monoCell}>{formatCacheStatus(row)}</td>
                            <td className={`${styles.monoCell} ${styles.numCol}`}>
                              {formatUsd(row.cost_usd)}
                            </td>
                            <td className={`${styles.monoCell} ${styles.numCol}`}>
                              {formatDurationMs(row.latency_ms)}
                            </td>
                            <td>
                              <ResultIndicator row={row} />
                            </td>
                          </tr>
                        );
                      })}
                      {renderedRows.length > 0 &&
                        !isVirtualized &&
                        exitingRows.map((row) => (
                          <tr
                            aria-hidden="true"
                            className={`${styles.row} ${styles.exitingRow}`}
                            key={`exit-${row.response_id}`}
                          >
                            <td colSpan={7}>
                              <span className={styles.rowSub}>{row.question}</span>
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </GlassCard>
            ) : (
              <ul
                aria-label="Gateway request log"
                className={styles.mobileList}
                style={
                  isVirtualized ? { height: totalTrackHeight, position: "relative" } : undefined
                }
              >
                {renderedRows.map((row, sliceIdx) => {
                  const isNew = Boolean(orderedState.newIds[row.response_id]);
                  const isSharedMobile =
                    !reducedMotion && sharedRowId === row.response_id && selectedId === null;
                  const absOffsetPx = (startIdx + sliceIdx) * rowHeight;
                  const liStyle = isVirtualized
                    ? {
                        position: "absolute" as const,
                        top: 0,
                        left: 0,
                        right: 0,
                        transform: `translate3d(0, ${String(absOffsetPx)}px, 0)`,
                        ...(isSharedMobile ? { viewTransitionName: "detail-expand-card" } : {}),
                      }
                    : isSharedMobile
                      ? { viewTransitionName: "detail-expand-card" }
                      : undefined;
                  return (
                    <li
                      className={isNew ? styles.newRow : undefined}
                      data-testid={`log-row-${row.response_id}`}
                      key={row.response_id}
                      onBlur={() => {
                        handleRowHoverEnd(row.response_id);
                      }}
                      onFocus={() => {
                        handleRowHoverStart(row.response_id);
                      }}
                      onMouseEnter={() => {
                        handleRowHoverStart(row.response_id);
                      }}
                      onMouseLeave={() => {
                        handleRowHoverEnd(row.response_id);
                      }}
                      ref={(el) => {
                        if (el) rowElMapRef.current.set(row.response_id, el);
                        else rowElMapRef.current.delete(row.response_id);
                      }}
                      style={liStyle}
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

                          <span
                            className={styles.questionText}
                            style={
                              isSharedMobile
                                ? { viewTransitionName: "detail-expand-title" }
                                : undefined
                            }
                          >
                            {row.question}
                          </span>

                          <div className={styles.mobileStats}>
                            <span>P(hard) {formatPHard(row.p_hard)}</span>
                            <span>Cache: {formatCacheStatus(row)}</span>
                            <span>{formatUsd(row.cost_usd)}</span>
                            <span>{formatDurationMs(row.latency_ms)}</span>
                          </div>
                        </button>
                      </GlassCard>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {isDesktop && (
            <LogDrawer
              className={styles.logInspectorCol}
              docked
              onClose={closeRow}
              record={selectedRecord}
              restoreFocusEl={restoreEl}
              sourceRect={sourceRect}
              transitionMode={transitionMode}
            />
          )}
        </div>
      )}

      {!isDesktop && (
        <LogDrawer
          onClose={closeRow}
          record={selectedRecord}
          restoreFocusEl={restoreEl}
          sourceRect={sourceRect}
          transitionMode={transitionMode}
        />
      )}
    </div>
  );
}
