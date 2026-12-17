import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useFocusTrap } from "../lib/useFocusTrap";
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
  commands: ReadonlyArray<PaletteCommand>;
  restoreFocusEl?: HTMLElement | null;
  onClose: () => void;
}

export function CommandPalette({
  open,
  commands,
  restoreFocusEl = null,
  onClose,
}: CommandPaletteProps) {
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
      const hay = `${cmd.group} ${cmd.title} ${cmd.description ?? ""} ${cmd.keywords ?? ""}`.toLowerCase();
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

  const groups: Array<{ label: string; items: Array<{ cmd: PaletteCommand; flatIdx: number }> }> = [];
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

        <ul
          aria-label="Available commands"
          className={styles.list}
          id={listboxId}
          role="listbox"
        >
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
