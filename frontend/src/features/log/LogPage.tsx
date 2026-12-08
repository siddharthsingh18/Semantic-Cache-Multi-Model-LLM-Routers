import { lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  AuthErrorBanner,
  Badge,
  type BadgeTone,
  BrandMark,
  Button,
  ChipGroup,
  EmptyState,
  ErrorBoundary,
  GlassCard,
  HeadlineReveal,
  Input,
  Skeleton,
  StatusIcon,
  type StatusIconKind,
} from "../../components";
import { formatUsd } from "../../lib/format";
import { useLog } from "../../lib/queries";
import type { GatewayRecord } from "../../lib/types";
import { useStaleFlag } from "../../lib/useConnectionStatus";
import { useMediaQuery } from "../../lib/useMediaQuery";
import { type SharedElementSpec, useTransition } from "../../lib/useTransition";
const LogDrawer = lazy(() => import("./LogDrawer").then((m) => ({ default: m.LogDrawer })));
import type { CardOriginRect } from "./LogDrawer";
import styles from "./LogPage.module.css";
import { logRecordTint } from "./logTint";

export type LogFilter = "all" | "cache" | "guard" | "small" | "large" | "errors";

const FILTERS: Array<{ id: LogFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "cache", label: "Cache hits" },
  { id: "guard", label: "Blocked by guard" },
  { id: "small", label: "Small" },
  { id: "large", label: "Large" },
  { id: "errors", label: "Errors" },
];

const VIRTUALIZE_THRESHOLD = 200;
const CARD_ROW_HEIGHT = 112;
const TABLE_ROW_HEIGHT = 54;
const OVERSCAN = 8;
const VIEWPORT_HEIGHT_FALLBACK = 600;

function isRowError(r: GatewayRecord): boolean {
  return (
    Boolean(r.error) ||
    r.finish_reason === "error" ||
    r.correct === false ||
    r.wrong_cache_hit === true
  );
}

function matchesFilter(r: GatewayRecord, filter: LogFilter): boolean {
  if (filter === "all") return true;
  if (filter === "cache") return r.cache_hit;
  if (filter === "guard") return r.cache_reason === "blocked by slot guard";
  if (filter === "small") return !r.cache_hit && r.model === "small";
  if (filter === "large") return !r.cache_hit && r.model === "large";
  return isRowError(r);
}

function matchesSearch(r: GatewayRecord, query: string): boolean {
  if (!query) return true;
  const q = query.toLowerCase();
  return (
    r.question.toLowerCase().includes(q) ||
    r.model.toLowerCase().includes(q) ||
    (r.answer?.toLowerCase().includes(q) ?? false) ||
    (r.cache_reason?.toLowerCase().includes(q) ?? false) ||
    (r.cached_from?.toLowerCase().includes(q) ?? false) ||
    r.response_id.toLowerCase().includes(q)
  );
}

function tierTone(model: string): BadgeTone {
  if (model === "cache") return "cache";
  if (model === "small") return "small";
  if (model === "large") return "large";
  return "neutral";
}

function cacheStatusDisplay(r: GatewayRecord): {
  text: string;
  tone: BadgeTone;
  iconKind: "hit" | "block" | null;
} {
  if (r.cache_hit) {
    const sim =
      r.cache_similarity !== null && r.cache_similarity !== undefined
        ? ` ${r.cache_similarity.toFixed(2)}`
        : "";
    return { text: `hit${sim}`, tone: "cache", iconKind: "hit" };
  }
  if (r.cache_reason === "blocked by slot guard") {
    return { text: "guard blocked", tone: "warning", iconKind: "block" };
  }
  return { text: r.cache_reason ?? "miss", tone: "neutral", iconKind: null };
}

function resultDisplay(r: GatewayRecord): {
  shortLabel: string;
  label: string;
  iconKind: StatusIconKind | null;
  toneClass: string;
} {
  if (r.wrong_cache_hit) {
    return {
      shortLabel: "wrong hit",
      label: "wrong cache hit",
      iconKind: "error",
      toneClass: styles.resultWarn,
    };
  }
  if (r.error || r.finish_reason === "error") {
    return {
      shortLabel: "error",
      label: "error",
      iconKind: "error",
      toneClass: styles.resultBad,
    };
  }
  if (r.correct === false) {
    return {
      shortLabel: "wrong",
      label: "wrong answer",
      iconKind: "error",
      toneClass: styles.resultBad,
    };
  }
  if (r.correct === true) {
    return {
      shortLabel: "correct",
      label: "correct",
      iconKind: "success",
      toneClass: styles.resultOk,
    };
  }
  return { shortLabel: "–", label: "not measured", iconKind: null, toneClass: "" };
}

export function LogPage() {
  const log = useLog({ pollMs: 2000 });
  const isDesktop = useMediaQuery("(min-width: 900px)", true);
  const {
    isSupported: vtSupported,
    navigate,
    reducedMotion,
    registerSharedHandler,
  } = useTransition();
  const [searchParams] = useSearchParams();
  const searchId = useId();

  const [filter, setFilter] = useState<LogFilter>("all");
  const [search, setSearch] = useState("");
  const selectedId = searchParams.get("request");
  const [originRect, setOriginRect] = useState<CardOriginRect | null>(null);
  const [usedViewTransition, setUsedViewTransition] = useState(false);

  // Stable row state: never reorders rows the user is reading.
  const [orderedRows, setOrderedRows] = useState<GatewayRecord[]>([]);
  const stale = useStaleFlag(log.dataUpdatedAt, orderedRows.length > 0);
  const [bufferedNewRows, setBufferedNewRows] = useState<GatewayRecord[]>([]);
  const [newRowIds, setNewRowIds] = useState<Set<string>>(() => new Set());
  const seenIdsRef = useRef<Set<string>>(new Set());
  const rowRefs = useRef<Map<string, HTMLElement>>(new Map());
  const rowTitleRefs = useRef<Map<string, HTMLElement>>(new Map());
  const rowGlowRefs = useRef<Map<string, HTMLElement>>(new Map());
  const lastOpenedIdRef = useRef<string | null>(null);
  const openedInSessionRef = useRef(false);
  const selectedIdRef = useRef<string | null>(null);
  selectedIdRef.current = selectedId;

  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(VIEWPORT_HEIGHT_FALLBACK);

  const mergeIncoming = useCallback((incoming: GatewayRecord[]) => {
    if (seenIdsRef.current.size === 0) {
      for (const r of incoming) {
        seenIdsRef.current.add(r.response_id);
      }
      setOrderedRows(incoming);
      return;
    }

    const incomingMap = new Map(incoming.map((r) => [r.response_id, r]));
    const fresh = incoming.filter((r) => !seenIdsRef.current.has(r.response_id));

    // Always keep existing rows in their current order, refreshing fields in place.
    setOrderedRows((prev) => prev.map((r) => incomingMap.get(r.response_id) ?? r));

    if (fresh.length === 0) {
      return;
    }

    for (const r of fresh) {
      seenIdsRef.current.add(r.response_id);
    }

    const isReadingMidList =
      selectedIdRef.current !== null ||
      (scrollRef.current ? scrollRef.current.scrollTop > 80 : false) ||
      (typeof window !== "undefined" && window.scrollY > 120);

    if (isReadingMidList) {
      setBufferedNewRows((prev) => [...fresh, ...prev]);
    } else {
      setOrderedRows((prev) => [...fresh, ...prev]);
      setNewRowIds(new Set(fresh.map((r) => r.response_id)));
    }
  }, []);

  useEffect(() => {
    if (log.isSuccess) {
      mergeIncoming(log.data);
    }
  }, [log.isSuccess, log.data, mergeIncoming]);

  const revealBuffered = () => {
    if (bufferedNewRows.length === 0) return;
    for (const r of bufferedNewRows) {
      seenIdsRef.current.add(r.response_id);
    }
    setOrderedRows((prev) => [...bufferedNewRows, ...prev]);
    setNewRowIds(new Set(bufferedNewRows.map((r) => r.response_id)));
    setBufferedNewRows([]);
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
  };

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const obs = new ResizeObserver((entries) => {
      const h = entries.at(0)?.contentRect.height ?? 0;
      if (h > 0) setViewportHeight(h);
    });
    obs.observe(el);
    return () => {
      obs.disconnect();
    };
  }, []);

  const filteredRows = useMemo(() => {
    const q = search.trim();
    return orderedRows.filter((r) => matchesFilter(r, filter) && matchesSearch(r, q));
  }, [orderedRows, filter, search]);

  const resolveRowSpec = useCallback((id: string): SharedElementSpec | null => {
    const card = rowRefs.current.get(id) ?? null;
    if (!card) return null;
    return {
      prefix: "request-detail",
      card,
      title: rowTitleRefs.current.get(id) ?? null,
      glow: rowGlowRefs.current.get(id) ?? null,
    };
  }, []);

  useEffect(() => {
    return registerSharedHandler({
      id: "log-detail",
      getKey: (loc) => {
        if (!loc.pathname.endsWith("/log")) return null;
        return new URLSearchParams(loc.search).get("request");
      },
      resolveSpec: resolveRowSpec,
    });
  }, [registerSharedHandler, resolveRowSpec]);

  const prevSelectedIdRef = useRef<string | null>(selectedId);
  useEffect(() => {
    const prev = prevSelectedIdRef.current;
    prevSelectedIdRef.current = selectedId;
    if (prev && !selectedId) {
      setOriginRect(null);
      setUsedViewTransition(false);
      rowRefs.current.get(prev)?.focus();
    }
  }, [selectedId]);

  const selectedRecord = useMemo(
    () => orderedRows.find((r) => r.response_id === selectedId) ?? null,
    [orderedRows, selectedId],
  );

  const openDrawer = (record: GatewayRecord) => {
    lastOpenedIdRef.current = record.response_id;
    openedInSessionRef.current = true;
    const sourceEl = rowRefs.current.get(record.response_id) ?? null;
    const rect = sourceEl ? sourceEl.getBoundingClientRect() : null;
    const nextOrigin =
      rect && rect.width > 0 && rect.height > 0
        ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
        : null;

    setOriginRect(nextOrigin);
    setUsedViewTransition(vtSupported && !reducedMotion && Boolean(sourceEl));
    navigate(`/log?request=${encodeURIComponent(record.response_id)}`, {
      kind: "shared",
      source: resolveRowSpec(record.response_id),
    });
  };

  const closeDrawer = useCallback(() => {
    if (!selectedIdRef.current) return;
    if (openedInSessionRef.current) {
      openedInSessionRef.current = false;
      navigate(-1);
      return;
    }
    navigate("/log", { kind: "shared" });
  }, [navigate]);

  const isVirtualized = filteredRows.length > VIRTUALIZE_THRESHOLD;
  const rowHeight = isDesktop ? TABLE_ROW_HEIGHT : CARD_ROW_HEIGHT;
  const startIndex = isVirtualized ? Math.max(0, Math.floor(scrollTop / rowHeight) - OVERSCAN) : 0;
  const endIndex = isVirtualized
    ? Math.min(filteredRows.length, Math.ceil((scrollTop + viewportHeight) / rowHeight) + OVERSCAN)
    : filteredRows.length;
  const visibleRows = filteredRows.slice(startIndex, endIndex);
  const topPad = startIndex * rowHeight;
  const bottomPad = Math.max(0, (filteredRows.length - endIndex) * rowHeight);

  const registerRowRef = (id: string, el: HTMLElement | null) => {
    if (el) {
      rowRefs.current.set(id, el);
    } else {
      rowRefs.current.delete(id);
    }
  };

  const registerMapRef = (map: Map<string, HTMLElement>, id: string, el: HTMLElement | null) => {
    if (el) {
      map.set(id, el);
    } else {
      map.delete(id);
    }
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <HeadlineReveal className={styles.title} text="Request log" />
          <p className={styles.subtitle}>
            Filter by routing tier, slot guard blocks, or errors, and inspect any request trace.
          </p>
        </div>
        <span className={styles.countMeta}>
          Showing {filteredRows.length} of {orderedRows.length}
          {stale.isStale ? (
            <>
              {" "}
              <Badge data-testid="log-stale-badge" tone="warning">
                Stale · {String(stale.staleSeconds)}s ago
              </Badge>
            </>
          ) : null}
        </span>
      </header>

      <div aria-live="polite" className={styles.searchLabel} data-testid="log-live-announcement">
        {newRowIds.size > 0
          ? `${String(newRowIds.size)} new gateway request${newRowIds.size === 1 ? "" : "s"} added to log.`
          : bufferedNewRows.length > 0
            ? `${String(bufferedNewRows.length)} new gateway request${bufferedNewRows.length === 1 ? "" : "s"} waiting.`
            : ""}
      </div>

      <GlassCard className={styles.controlsCard} enterIndex={0} enterRole="hero">
        <div className={styles.searchRow}>
          <label className={styles.searchLabel} htmlFor={searchId}>
            Search requests
          </label>
          <Input
            id={searchId}
            onChange={(e) => {
              setSearch(e.target.value);
              setScrollTop(0);
            }}
            placeholder="Search prompts, answers, tier, or ID..."
            type="search"
            value={search}
            wrapperClassName={styles.searchInputWrap}
          />
          {(filter !== "all" || search.trim() !== "") && (
            <Button
              onClick={() => {
                setFilter("all");
                setSearch("");
              }}
              variant="ghost"
            >
              Clear
            </Button>
          )}
        </div>

        <ChipGroup
          ariaLabel="Log filters"
          bare
          className={styles.chipsRow}
          items={FILTERS}
          onChange={(nextFilter) => {
            setFilter(nextFilter);
            setScrollTop(0);
          }}
          value={filter}
        />
      </GlassCard>

      {bufferedNewRows.length > 0 && (
        <GlassCard className={styles.newBanner} tint="teal">
          <span className={styles.subtitle}>
            {bufferedNewRows.length} new request{bufferedNewRows.length === 1 ? "" : "s"} arrived
            while reading.
          </span>
          <Button onClick={revealBuffered} variant="primary">
            Show new
          </Button>
        </GlassCard>
      )}

      {log.isPending && orderedRows.length === 0 && (
        <div aria-busy="true" className={styles.skeletonList} data-testid="log-skeleton">
          <div className={styles.loadingBanner}>
            <BrandMark animated decorative loading size={24} />
            <span>Loading gateway log…</span>
          </div>
          <Skeleton height="3.5rem" variant="rect" />
          <Skeleton height="3.5rem" variant="rect" />
          <Skeleton height="3.5rem" variant="rect" />
        </div>
      )}

      {log.isError && orderedRows.length === 0 && (
        <AuthErrorBanner
          error={log.error}
          onRetry={() => {
            void log.refetch();
          }}
          retrying={log.isFetching}
          title="Log unavailable"
        />
      )}

      {log.isError && orderedRows.length > 0 && (
        <AuthErrorBanner
          error={log.error}
          onRetry={() => {
            void log.refetch();
          }}
          retrying={log.isFetching}
          title="Refresh paused"
        />
      )}

      {log.isSuccess && orderedRows.length === 0 && (
        <EmptyState
          description="Send a prompt on Ask or replay sample traffic on Overview."
          illustration="empty-log"
          title="No requests logged"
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
          description="Clear the search or switch tiers to see logged requests."
          illustration="empty-log"
          title="No matches"
        />
      )}

      {filteredRows.length > 0 && (
        <ErrorBoundary
          compact
          fallbackTitle="Log rows unavailable"
          onRetry={() => {
            void log.refetch();
          }}
          resetKey={orderedRows.length}
        >
          <div
            className={
              isVirtualized ? `${styles.scrollArea} ${styles.scrollVirtualized}` : styles.scrollArea
            }
            data-virtualized={isVirtualized ? "true" : "false"}
            onScroll={(e) => {
              if (isVirtualized) {
                setScrollTop(e.currentTarget.scrollTop);
              }
            }}
            ref={scrollRef}
          >
            {isDesktop ? (
              <GlassCard className={styles.tableCard}>
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th className={styles.colQuestion} scope="col">
                          Question
                        </th>
                        <th className={styles.colTier} scope="col">
                          Tier
                        </th>
                        <th className={styles.colPhard} scope="col">
                          P(hard)
                        </th>
                        <th className={styles.colCache} scope="col">
                          Cache
                        </th>
                        <th className={styles.colCost} scope="col">
                          Cost
                        </th>
                        <th className={styles.colLatency} scope="col">
                          Latency
                        </th>
                        <th className={styles.colResult} scope="col">
                          Result
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {topPad > 0 && (
                        <tr aria-hidden="true">
                          <td colSpan={7} style={{ height: `${String(topPad)}px`, padding: 0 }} />
                        </tr>
                      )}
                      {visibleRows.map((row) => {
                        const cacheInfo = cacheStatusDisplay(row);
                        const resInfo = resultDisplay(row);
                        const isSelected = row.response_id === selectedId;
                        const isNew = newRowIds.has(row.response_id);
                        const rowClasses = [
                          styles.tableRow,
                          isSelected ? styles.tableRowSelected : "",
                          isNew ? styles.rowNew : "",
                        ]
                          .filter(Boolean)
                          .join(" ");

                        return (
                          <tr className={rowClasses} key={row.response_id}>
                            <td>
                              <button
                                className={styles.rowTrigger}
                                onClick={() => {
                                  openDrawer(row);
                                }}
                                ref={(el) => {
                                  registerRowRef(row.response_id, el);
                                }}
                                type="button"
                              >
                                <span
                                  className={styles.rowTriggerText}
                                  ref={(el) => {
                                    registerMapRef(rowTitleRefs.current, row.response_id, el);
                                  }}
                                >
                                  {row.question}
                                </span>
                              </button>
                            </td>
                            <td>
                              <span
                                ref={(el) => {
                                  registerMapRef(rowGlowRefs.current, row.response_id, el);
                                }}
                                style={{ display: "inline-flex" }}
                              >
                                <Badge tone={tierTone(row.model)}>{row.model}</Badge>
                              </span>
                            </td>
                            <td className={styles.mono}>
                              {row.p_hard !== null && row.p_hard !== undefined
                                ? row.p_hard.toFixed(2)
                                : "–"}
                            </td>
                            <td>
                              {cacheInfo.iconKind ? (
                                <Badge
                                  icon={<StatusIcon kind={cacheInfo.iconKind} size={12} />}
                                  tone={cacheInfo.tone}
                                >
                                  {cacheInfo.text}
                                </Badge>
                              ) : (
                                <span className={styles.mono}>{cacheInfo.text}</span>
                              )}
                            </td>
                            <td className={styles.mono}>{formatUsd(row.cost_usd)}</td>
                            <td className={styles.mono}>{Math.round(row.latency_ms)} ms</td>
                            <td
                              aria-label={resInfo.label}
                              className={`${styles.resultCell} ${resInfo.toneClass}`}
                            >
                              <span
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  justifyContent: "center",
                                  gap: "0.25rem",
                                  fontSize: "var(--font-size-xs)",
                                  fontWeight: "var(--font-weight-medium)",
                                }}
                              >
                                {resInfo.iconKind && (
                                  <StatusIcon kind={resInfo.iconKind} size={13} />
                                )}
                                <span>{resInfo.shortLabel}</span>
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                      {bottomPad > 0 && (
                        <tr aria-hidden="true">
                          <td
                            colSpan={7}
                            style={{ height: `${String(bottomPad)}px`, padding: 0 }}
                          />
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </GlassCard>
            ) : (
              <div className={styles.cardList}>
                {topPad > 0 && <div aria-hidden="true" style={{ height: `${String(topPad)}px` }} />}
                {visibleRows.map((row, idx) => {
                  const cacheInfo = cacheStatusDisplay(row);
                  const resInfo = resultDisplay(row);
                  const isNew = newRowIds.has(row.response_id);

                  const tint = logRecordTint(row);
                  const cardTint = tint === "amber" ? undefined : tint;

                  return (
                    <GlassCard
                      className={isNew ? `${styles.rowCard} ${styles.rowNew}` : styles.rowCard}
                      elementRef={(el) => {
                        registerRowRef(row.response_id, el);
                      }}
                      enterIndex={isVirtualized ? undefined : Math.min(idx, 8)}
                      key={row.response_id}
                      onClick={() => {
                        openDrawer(row);
                      }}
                      pressable
                      tint={cardTint}
                    >
                      <div className={styles.rowCardTop}>
                        <span
                          className={styles.rowQuestion}
                          ref={(el) => {
                            registerMapRef(rowTitleRefs.current, row.response_id, el);
                          }}
                        >
                          {row.question}
                        </span>
                        <span
                          aria-label={resInfo.label}
                          className={resInfo.toneClass}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "0.25rem",
                            flexShrink: 0,
                            fontSize: "var(--font-size-xs)",
                            fontWeight: "var(--font-weight-medium)",
                          }}
                        >
                          {resInfo.iconKind && <StatusIcon kind={resInfo.iconKind} size={13} />}
                          <span>{resInfo.shortLabel}</span>
                        </span>
                      </div>
                      <div className={styles.rowCardMeta}>
                        <div className={styles.rowMetaBadges}>
                          <span
                            ref={(el) => {
                              registerMapRef(rowGlowRefs.current, row.response_id, el);
                            }}
                            style={{ display: "inline-flex" }}
                          >
                            <Badge tone={tierTone(row.model)}>{row.model}</Badge>
                          </span>
                          {cacheInfo.iconKind ? (
                            <Badge
                              icon={<StatusIcon kind={cacheInfo.iconKind} size={12} />}
                              tone={cacheInfo.tone}
                            >
                              {cacheInfo.text}
                            </Badge>
                          ) : (
                            <span className={styles.rowMetaNote}>{cacheInfo.text}</span>
                          )}
                        </div>
                        <div className={styles.rowMetaNums}>
                          <span>
                            P(hard){" "}
                            {row.p_hard !== null && row.p_hard !== undefined
                              ? row.p_hard.toFixed(2)
                              : "–"}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{formatUsd(row.cost_usd)}</span>
                          <span aria-hidden="true">·</span>
                          <span>{Math.round(row.latency_ms)} ms</span>
                        </div>
                      </div>
                    </GlassCard>
                  );
                })}
                {bottomPad > 0 && (
                  <div aria-hidden="true" style={{ height: `${String(bottomPad)}px` }} />
                )}
              </div>
            )}
          </div>
        </ErrorBoundary>
      )}

      {selectedRecord !== null && (
        <Suspense fallback={null}>
          <LogDrawer
            onClose={closeDrawer}
            originRect={originRect}
            record={selectedRecord}
            usedViewTransition={usedViewTransition}
          />
        </Suspense>
      )}
    </div>
  );
}
