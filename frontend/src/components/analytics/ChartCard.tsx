import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import type { AnalyticsTabId } from "../../features/analytics/analyticsStore";
import type { HonestyBadge } from "../../features/analytics/selectors";
import { useFocusTrap } from "../../lib/useFocusTrap";
import { Badge } from "../Badge";
import { ChartEmptyGuide, type ChartEmptyVariant } from "../ChartEmptyGuide";
import { ErrorState } from "../ErrorState";
import { GlassCard } from "../GlassCard";
import { PrismIcon } from "../PrismIcon";
import { Skeleton } from "../Skeleton";
import { Tooltip } from "../Tooltip";
import styles from "./AnalyticsCharts.module.css";
import {
  badgeToneForHonesty,
  buildCsvContent,
  exportSvgElementToPng,
  triggerDownload,
} from "./chartUtils";
import { useChartEntrance } from "./useChartEntrance";

export interface ChartCardProps {
  title: string;
  tabId?: AnalyticsTabId;
  tint?: "teal" | "violet" | "indigo" | "neutral";
  takeaway?: string | null;
  badge: HonestyBadge;
  n?: number | null;
  updatedAt?: string | null;
  howToRead: string;
  footnote?: string | null;
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  empty?: boolean;
  emptyVariant?: ChartEmptyVariant;
  emptyDescription?: string;
  csv?: {
    filename: string;
    headers: ReadonlyArray<string>;
    rows: ReadonlyArray<ReadonlyArray<string | number | boolean | null | undefined>>;
  };
  pngFilename?: string;
  tableSummary?: {
    caption: string;
    headers: ReadonlyArray<string>;
    rows: ReadonlyArray<ReadonlyArray<string | number>>;
  };
  children: ReactNode;
}

export function ChartCard({
  title,
  tabId,
  tint = "neutral",
  takeaway,
  badge,
  n,
  updatedAt,
  howToRead,
  footnote,
  loading = false,
  error,
  onRetry,
  empty = false,
  emptyVariant = "line",
  emptyDescription = "Data for this view has not been generated yet.",
  csv,
  pngFilename,
  tableSummary,
  children,
}: ChartCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const actionsRef = useRef<HTMLDivElement | null>(null);
  const modalRef = useRef<HTMLDivElement | null>(null);
  const fsBtnRef = useRef<HTMLButtonElement | null>(null);
  const titleId = useId();
  const menuId = useId();
  const { animating } = useChartEntrance(cardRef, `${tabId ?? "standalone"}:${title}`, tabId);

  useFocusTrap({
    active: fullscreen,
    containerRef: modalRef,
    onEscape: () => {
      setFullscreen(false);
    },
    restoreFocusEl: fsBtnRef.current,
  });

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onDocDown = (e: MouseEvent) => {
      if (!actionsRef.current?.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  const handleExportCsv = () => {
    setMenuOpen(false);
    if (!csv) return;
    triggerDownload(csv.filename, "text/csv;charset=utf-8", buildCsvContent(csv.headers, csv.rows));
  };

  const handleExportPng = () => {
    setMenuOpen(false);
    const svg = bodyRef.current?.querySelector("svg");
    if (!svg) return;
    const safeName = pngFilename ?? `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.png`;
    void exportSvgElementToPng(svg, safeName);
  };

  const cardInner = (
    <div ref={cardRef} data-animating={animating ? "true" : undefined}>
      <GlassCard className={styles.card} tint={tint}>
        <div className={styles.header}>
          <div className={styles.titleGroup}>
            <div className={styles.titleRow}>
              <h3 className={styles.title} id={titleId}>
                {title}
              </h3>
              <Badge tone={badgeToneForHonesty(badge)}>{badge}</Badge>
            </div>
            {takeaway && <p className={styles.takeaway}>{takeaway}</p>}
            <div className={styles.metaRow}>
              {typeof n === "number" && Number.isFinite(n) && <span>n={n.toLocaleString()}</span>}
              {updatedAt && <span>{updatedAt}</span>}
            </div>
          </div>

          <div className={styles.actions} ref={actionsRef}>
            <Tooltip content={howToRead}>
              <button aria-label={`How to read ${title}`} className={styles.iconBtn} type="button">
                <PrismIcon name="info" size={16} />
              </button>
            </Tooltip>
            <button
              aria-controls={menuId}
              aria-expanded={menuOpen}
              aria-haspopup="menu"
              aria-label={`Export ${title}`}
              className={styles.iconBtn}
              onClick={() => {
                setMenuOpen((o) => !o);
              }}
              type="button"
            >
              <PrismIcon name="export" size={16} />
            </button>
            {menuOpen && (
              <div className={styles.menu} id={menuId} role="menu">
                <button
                  className={styles.menuItem}
                  disabled={!csv}
                  onClick={handleExportCsv}
                  role="menuitem"
                  type="button"
                >
                  Export CSV
                </button>
                <button
                  className={styles.menuItem}
                  disabled={empty || loading || Boolean(error)}
                  onClick={handleExportPng}
                  role="menuitem"
                  type="button"
                >
                  Export PNG
                </button>
              </div>
            )}
            <button
              aria-label={fullscreen ? `Close fullscreen ${title}` : `Fullscreen ${title}`}
              className={styles.iconBtn}
              onClick={() => {
                setFullscreen((f) => !f);
              }}
              ref={fullscreen ? undefined : fsBtnRef}
              type="button"
            >
              <PrismIcon name={fullscreen ? "close" : "plus"} size={16} />
            </button>
          </div>
        </div>

        <div className={styles.chartBody} ref={bodyRef}>
          {loading ? (
            <div aria-busy="true" role="status">
              <Skeleton height="13rem" variant="rect" />
            </div>
          ) : error ? (
            <ErrorState
              headingLevel="h3"
              message={error instanceof Error ? error.message : "Failed to load benchmark source."}
              onRetry={onRetry}
              title={`${title} unavailable`}
            />
          ) : empty ? (
            <ChartEmptyGuide
              description={emptyDescription}
              subTitle={title}
              variant={emptyVariant}
            />
          ) : (
            children
          )}
        </div>

        {tableSummary && !loading && !error && !empty && (
          <table className={styles.srOnly}>
            <caption>{tableSummary.caption}</caption>
            <thead>
              <tr>
                {tableSummary.headers.map((h) => (
                  <th key={h} scope="col">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {tableSummary.rows.map((row, ri) => (
                <tr key={ri}>
                  {row.map((cell, ci) => (
                    <td key={ci}>{String(cell)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {footnote && <p className={styles.footnote}>{footnote}</p>}
      </GlassCard>
    </div>
  );

  if (fullscreen) {
    return (
      <div
        aria-labelledby={titleId}
        aria-modal="true"
        className={styles.fullscreenBackdrop}
        role="dialog"
      >
        <div className={styles.fullscreenInner} ref={modalRef}>
          {cardInner}
        </div>
      </div>
    );
  }

  return cardInner;
}
