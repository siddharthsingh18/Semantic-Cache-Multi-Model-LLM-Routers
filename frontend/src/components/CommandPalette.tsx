import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate } from "react-router-dom";
import { clearAuthCredentials, useAuthCredentials } from "../lib/authStore";
import {
  toggleDensityMode,
  toggleRailCollapsed,
  useDensityMode,
  useRailCollapsed,
} from "../lib/densityStore";
import { setMoodPreferences } from "../lib/moodStore";
import { setMotionOverride } from "../lib/motionStore";
import { useFocusTrap } from "../lib/useFocusTrap";
import { useTransition } from "../lib/useTransition";
import { inferRouteDirection } from "../lib/viewTransitions";
import styles from "./CommandPalette.module.css";
import { PrismIcon, type PrismIconName } from "./PrismIcon";

export interface PaletteCommand {
  id: string;
  group: "Navigate" | "Filter Log" | "Theme & Mode" | "Workspace" | "Actions";
  title: string;
  description?: string;
  keywords?: string;
  shortcut?: string;
  icon: PrismIconName;
  run: () => void;
}

export interface CommandPaletteProps {
  open: boolean;
  commands?: ReadonlyArray<PaletteCommand>;
  onOpenShortcuts?: () => void;
  restoreFocusEl?: HTMLElement | null;
  onClose: () => void;
}

export function CommandPalette({
  open,
  commands: externalCommands,
  onOpenShortcuts,
  restoreFocusEl = null,
  onClose,
}: CommandPaletteProps) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const { startTransition } = useTransition();
  const creds = useAuthCredentials();
  const densityMode = useDensityMode();
  const railCollapsed = useRailCollapsed();
  const hasCreds = Boolean(creds.apiKey.trim() || creds.adminToken.trim());

  const defaultCommands = useMemo<PaletteCommand[]>(() => {
    const go = (to: string) => {
      inferRouteDirection(location.pathname, to);
      startTransition(() => {
        navigate(to);
      });
    };
    return [
      {
        id: "nav-overview",
        group: "Navigate",
        title: "Overview",
        description: "Hero savings, prism lens, KPIs, and insights",
        keywords: "home dashboard stats",
        shortcut: "G O",
        icon: "overview",
        run: () => go("/"),
      },
      {
        id: "nav-ask",
        group: "Navigate",
        title: "Ask",
        description: "Send a prompt and trace cache, guard, and router",
        keywords: "prompt test playground",
        shortcut: "G A",
        icon: "ask",
        run: () => go("/ask"),
      },
      {
        id: "nav-log",
        group: "Navigate",
        title: "Request Log",
        description: "Inspect individual cached and routed requests",
        keywords: "table history trace",
        shortcut: "G L",
        icon: "log",
        run: () => go("/log"),
      },
      {
        id: "nav-review",
        group: "Navigate",
        title: "Human Review",
        description: "Review quarantined cache hits, judge vs human accuracy, and purge",
        keywords: "review quarantine feedback human judge",
        shortcut: "G V",
        icon: "guard",
        run: () => go("/review"),
      },
      {
        id: "nav-analytics",
        group: "Navigate",
        title: "Analytics",
        description: "Live telemetry, held-out cache pairs, QA routing, and load curves",
        keywords: "charts benchmarks stats pareto eval",
        shortcut: "G N",
        icon: "tiers",
        run: () => go("/analytics"),
      },
      {
        id: "nav-analytics-live",
        group: "Navigate",
        title: "Analytics: Live Telemetry",
        description: "Live request flow, similarity histogram, latency ECDF, and spend band",
        keywords: "analytics telemetry similarity latency shadow",
        icon: "cache",
        run: () => go("/analytics?tab=live"),
      },
      {
        id: "nav-analytics-cache",
        group: "Navigate",
        title: "Analytics: Cache Benchmarks",
        description: "Held-out precision/recall CIs, guard waterfall, and latency frontier",
        keywords: "analytics cache embedder minilm tfidf guard",
        icon: "guard",
        run: () => go("/analytics?tab=cache"),
      },
      {
        id: "nav-analytics-router",
        group: "Navigate",
        title: "Analytics: Router Benchmarks",
        description: "Public QA Pareto frontier, random baselines, sweeps, and calibration CV",
        keywords: "analytics router gsm8k mmlu pareto calibration",
        icon: "router",
        run: () => go("/analytics?tab=router"),
      },
      {
        id: "nav-analytics-system",
        group: "Navigate",
        title: "Analytics: System & Throughput",
        description: "Measured concurrency scaling vs separated simulated Zipf evaluation",
        keywords: "analytics throughput rps batching warmup simulation",
        icon: "model",
        run: () => go("/analytics?tab=system"),
      },
      {
        id: "nav-settings",
        group: "Navigate",
        title: "Gateway Settings",
        description: "Session credentials, mood, density, and admin actions",
        keywords: "auth token api key theme",
        shortcut: "G S",
        icon: "settings",
        run: () => go("/settings"),
      },
      {
        id: "log-hits",
        group: "Filter Log",
        title: "Log: Cache hits",
        description: "Show requests resolved from semantic cache",
        keywords: "filter semantic hit",
        icon: "cache",
        run: () => go("/log?filter=hits"),
      },
      {
        id: "log-blocked",
        group: "Filter Log",
        title: "Log: Near-misses blocked",
        description: "Show requests stopped by Slot Guard",
        keywords: "filter guard near-miss",
        icon: "guard",
        run: () => go("/log?filter=blocked"),
      },
      {
        id: "log-errors",
        group: "Filter Log",
        title: "Log: Errors & anomalies",
        description: "Show wrong cache hits and handler failures",
        keywords: "filter error anomaly wrong",
        icon: "error",
        run: () => go("/log?filter=errors"),
      },
      {
        id: "theme-auto",
        group: "Theme & Mode",
        title: "Appearance: Live mood (Auto)",
        description: "Adapt palette dynamically to gateway performance",
        keywords: "theme dark light auto",
        icon: "router",
        run: () => {
          setMoodPreferences({ appearance: "auto-mood", mood: "auto" });
        },
      },
      {
        id: "theme-calm",
        group: "Theme & Mode",
        title: "Theme: Calm (Dark purple)",
        keywords: "mood violet dark",
        icon: "overview",
        run: () => {
          setMoodPreferences({ appearance: "dark", mood: "calm" });
        },
      },
      {
        id: "theme-dawn",
        group: "Theme & Mode",
        title: "Theme: Dawn (Light mode)",
        keywords: "mood light peach lavender",
        icon: "ask",
        run: () => {
          setMoodPreferences({ appearance: "light", mood: "dawn" });
        },
      },
      {
        id: "theme-hit-streak",
        group: "Theme & Mode",
        title: "Theme: Hit streak (Teal)",
        keywords: "mood teal cache",
        icon: "cache",
        run: () => {
          setMoodPreferences({ appearance: "dark", mood: "hit-streak" });
        },
      },
      {
        id: "motion-full",
        group: "Theme & Mode",
        title: "Motion: Full",
        keywords: "animation motion webgl",
        icon: "tiers",
        run: () => {
          setMotionOverride("full");
        },
      },
      {
        id: "motion-reduced",
        group: "Theme & Mode",
        title: "Motion: Reduced",
        keywords: "animation reduced accessibility",
        icon: "tiers",
        run: () => {
          setMotionOverride("reduced");
        },
      },
      {
        id: "ws-density",
        group: "Workspace",
        title:
          densityMode === "compact" ? "Switch to Comfortable density" : "Switch to Compact density",
        description: "Scales global spacing tokens while keeping 44 px touch targets",
        keywords: "compact comfortable spacing layout",
        icon: "filter",
        run: () => {
          toggleDensityMode();
        },
      },
      {
        id: "ws-rail",
        group: "Workspace",
        title: railCollapsed ? "Expand navigation rail" : "Collapse rail to icons",
        description: "Switch desktop navigation between wide labels and compact icons",
        keywords: "sidebar collapse icons ultra-wide",
        shortcut: "[",
        icon: "back",
        run: () => {
          toggleRailCollapsed();
        },
      },
      {
        id: "act-refresh",
        group: "Actions",
        title: "Refresh gateway telemetry",
        description: "Re-fetch stats, log, health, and config now",
        keywords: "reload stats poll",
        icon: "router",
        run: () => {
          void qc.invalidateQueries();
        },
      },
      ...(onOpenShortcuts
        ? [
            {
              id: "act-shortcuts",
              group: "Actions" as const,
              title: "Open keyboard shortcuts",
              keywords: "help keys",
              shortcut: "?",
              icon: "info" as const,
              run: onOpenShortcuts,
            },
          ]
        : []),
      ...(hasCreds
        ? [
            {
              id: "act-clear-creds",
              group: "Actions" as const,
              title: "Clear session credentials",
              keywords: "logout api key admin token",
              icon: "close" as const,
              run: () => {
                clearAuthCredentials();
              },
            },
          ]
        : []),
    ];
  }, [
    densityMode,
    hasCreds,
    location.pathname,
    navigate,
    onOpenShortcuts,
    qc,
    railCollapsed,
    startTransition,
  ]);

  const commands = externalCommands ?? defaultCommands;
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const listboxId = useId();
  const titleId = useId();

  useFocusTrap({
    active: open,
    containerRef: dialogRef,
    onEscape: onClose,
    restoreFocusEl,
  });

  useEffect(() => {
    if (!open) {
      setQuery("");
      setActiveIndex(0);
      return;
    }
    const t = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 0);
    return () => {
      window.clearTimeout(t);
    };
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter((cmd) => {
      const hay =
        `${cmd.group} ${cmd.title} ${cmd.description ?? ""} ${cmd.keywords ?? ""}`.toLowerCase();
      return hay.includes(q);
    });
  }, [commands, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  if (!open) return null;

  const clampedIdx = Math.max(0, Math.min(filtered.length - 1, activeIndex));
  const activeOption = filtered[clampedIdx];

  const execute = (cmd: PaletteCommand | undefined) => {
    if (!cmd) return;
    onClose();
    cmd.run();
  };

  const groups: Array<{ label: string; items: Array<{ cmd: PaletteCommand; flatIdx: number }> }> =
    [];
  let runningIdx = 0;
  for (const cmd of filtered) {
    let grp = groups.find((g) => g.label === cmd.group);
    if (!grp) {
      grp = { label: cmd.group, items: [] };
      groups.push(grp);
    }
    grp.items.push({ cmd, flatIdx: runningIdx });
    runningIdx += 1;
  }

  return (
    <div
      className={styles.backdrop}
      data-testid="command-palette-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        aria-labelledby={titleId}
        aria-modal="true"
        className={styles.dialog}
        data-testid="command-palette"
        ref={dialogRef}
        role="dialog"
        tabIndex={-1}
      >
        <h2 className="srOnly" id={titleId}>
          Command palette
        </h2>
        <div className={styles.searchRow}>
          <span aria-hidden="true" className={styles.searchIcon}>
            <PrismIcon name="search" size={18} />
          </span>
          <input
            aria-activedescendant={activeOption ? `${listboxId}-${activeOption.id}` : undefined}
            aria-autocomplete="list"
            aria-controls={listboxId}
            aria-expanded="true"
            aria-label="Search commands"
            className={styles.input}
            data-testid="command-palette-input"
            onChange={(e) => {
              setQuery(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                if (filtered.length > 0) {
                  setActiveIndex((i) => (i + 1) % filtered.length);
                }
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                if (filtered.length > 0) {
                  setActiveIndex((i) => (i - 1 + filtered.length) % filtered.length);
                }
              } else if (e.key === "Enter" && filtered.length > 0) {
                e.preventDefault();
                execute(activeOption);
              }
            }}
            placeholder="Jump to route, filter log, switch theme, density…"
            ref={inputRef}
            role="combobox"
            type="search"
            value={query}
          />
          <span className={styles.escBadge}>Esc</span>
        </div>

        <ul aria-label="Available commands" className={styles.list} id={listboxId} role="listbox">
          {filtered.length === 0 ? (
            <li className={styles.empty}>No matching commands for &ldquo;{query}&rdquo;.</li>
          ) : (
            groups.map((grp) => (
              <li key={grp.label} role="presentation">
                <div className={styles.groupLabel}>{grp.label}</div>
                {grp.items.map(({ cmd, flatIdx }) => {
                  const selected = flatIdx === clampedIdx;
                  return (
                    <button
                      aria-selected={selected}
                      className={styles.option}
                      data-testid={`cmd-${cmd.id}`}
                      id={`${listboxId}-${cmd.id}`}
                      key={cmd.id}
                      onClick={() => {
                        execute(cmd);
                      }}
                      onMouseEnter={() => {
                        setActiveIndex(flatIdx);
                      }}
                      role="option"
                      type="button"
                    >
                      <span className={styles.optionLeft}>
                        <PrismIcon className={styles.optionIcon} name={cmd.icon} size={16} />
                        <span className={styles.optionCopy}>
                          <span className={styles.optionTitle}>{cmd.title}</span>
                          {cmd.description && (
                            <span className={styles.optionDesc}>{cmd.description}</span>
                          )}
                        </span>
                      </span>
                      {cmd.shortcut && <kbd className={styles.shortcutKey}>{cmd.shortcut}</kbd>}
                    </button>
                  );
                })}
              </li>
            ))
          )}
        </ul>

        <div className={styles.footer}>
          <span>↑ ↓ navigate · Enter run · Esc close</span>
          <span>{filtered.length} commands</span>
        </div>
      </div>
    </div>
  );
}
