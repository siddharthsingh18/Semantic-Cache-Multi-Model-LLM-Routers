import { type ReactNode, useMemo } from "react";
import type { WhiskerGroup } from "../../features/analytics/selectors";
import styles from "./AnalyticsCharts.module.css";
import { computeNiceTicks } from "./chartUtils";
import { WhiskerBarChart } from "./WhiskerBarChart";

export interface SmallMultiplePanel {
  id?: string;
  title: string;
  subtitle?: string;
  groups?: ReadonlyArray<WhiskerGroup>;
}

export interface SmallMultiplesProps<T extends SmallMultiplePanel = SmallMultiplePanel> {
  panels: ReadonlyArray<T>;
  yUnit?: string;
  yDomain?: [number, number];
  baseline?: { value: number; label: string };
  ariaLabel?: string;
  renderPanel?: (panel: T, sharedYDomain: [number, number] | undefined) => ReactNode;
}

/** Responsive category grid repeating small-multiple charts across panels with one shared Y domain. */
export function SmallMultiples<T extends SmallMultiplePanel = SmallMultiplePanel>({
  panels,
  yUnit = "",
  yDomain,
  baseline,
  ariaLabel = "Small multiples grid",
  renderPanel,
}: SmallMultiplesProps<T>) {
  const sharedDomain = useMemo<[number, number] | undefined>(() => {
    if (yDomain) return yDomain;
    const vals: number[] = [];
    for (const panel of panels) {
      for (const group of panel.groups ?? []) {
        for (const item of group.items) {
          vals.push(item.value);
          if (item.ciLow !== undefined) vals.push(item.ciLow);
          if (item.ciHigh !== undefined) vals.push(item.ciHigh);
        }
      }
    }
    if (vals.length === 0) return undefined;
    if (baseline !== undefined) vals.push(baseline.value);
    const minVal = Math.min(0, ...vals);
    const maxVal = Math.max(...vals);
    const ticks = computeNiceTicks(minVal, maxVal === minVal ? minVal + 1 : maxVal, 4);
    return [ticks[0], ticks[ticks.length - 1]];
  }, [panels, yDomain, baseline]);

  if (panels.length === 0) return null;

  return (
    <div aria-label={ariaLabel} className={styles.multiplesGrid} role="region">
      {panels.map((panel, idx) => (
        <section key={panel.id ?? `${panel.title}-${idx}`} className={styles.multipleCell}>
          <header>
            <h4 className={styles.multipleTitle}>{panel.title}</h4>
            {panel.subtitle && <div className={styles.axisUnit}>{panel.subtitle}</div>}
          </header>
          {renderPanel ? (
            renderPanel(panel, sharedDomain)
          ) : panel.groups && panel.groups.length > 0 ? (
            <WhiskerBarChart
              ariaLabel={`${panel.title} comparison`}
              baseline={baseline}
              compact
              groups={panel.groups}
              yDomain={sharedDomain}
              yUnit={yUnit}
            />
          ) : null}
        </section>
      ))}
    </div>
  );
}
