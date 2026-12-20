import { useId, useRef } from "react";
import { useFocusTrap } from "../lib/useFocusTrap";
import { Button } from "./Button";
import styles from "./ShortcutsModal.module.css";

export interface ShortcutsModalProps {
  open: boolean;
  restoreFocusEl?: HTMLElement | null;
  onClose: () => void;
}

interface ShortcutEntry {
  label: string;
  keys: string[];
}

const GROUPS: Array<{ title: string; items: ShortcutEntry[] }> = [
  {
    title: "Global",
    items: [
      { label: "Open command palette", keys: ["⌘/Ctrl", "K"] },
      { label: "Show keyboard shortcuts", keys: ["?"] },
      { label: "Toggle sidebar rail (desktop)", keys: ["["] },
      { label: "Close active dialog or drawer", keys: ["Esc"] },
    ],
  },
  {
    title: "Navigate",
    items: [
      { label: "Go to Overview", keys: ["G", "O"] },
      { label: "Go to Ask", keys: ["G", "A"] },
      { label: "Go to Request Log", keys: ["G", "L"] },
      { label: "Go to Human Review", keys: ["G", "V"] },
      { label: "Go to Settings", keys: ["G", "S"] },
    ],
  },
  {
    title: "Charts & Inspector",
    items: [
      { label: "Scrub Spend or Heat Strip", keys: ["←", "→"] },
      { label: "Jump to first / last sample", keys: ["Home", "End"] },
    ],
  },
  {
    title: "Ask",
    items: [{ label: "Submit prompt", keys: ["⌘/Ctrl", "Enter"] }],
  },
];

export function ShortcutsModal({ open, restoreFocusEl = null, onClose }: ShortcutsModalProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();

  useFocusTrap({
    active: open,
    containerRef: dialogRef,
    onEscape: onClose,
    restoreFocusEl,
  });

  if (!open) return null;

  return (
    <div
      className={styles.backdrop}
      data-testid="shortcuts-modal-backdrop"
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
        data-testid="shortcuts-modal"
        ref={dialogRef}
        role="dialog"
        tabIndex={-1}
      >
        <div className={styles.header}>
          <h2 className={styles.title} id={titleId}>
            Keyboard shortcuts
          </h2>
          <Button aria-label="Close keyboard shortcuts" onClick={onClose} variant="ghost">
            Close
          </Button>
        </div>

        <div className={styles.groups}>
          {GROUPS.map((group) => (
            <section className={styles.group} key={group.title}>
              <h3 className={styles.groupTitle}>{group.title}</h3>
              <ul className={styles.list}>
                {group.items.map((item) => (
                  <li className={styles.row} key={item.label}>
                    <span className={styles.desc}>{item.label}</span>
                    <span className={styles.keys}>
                      {item.keys.map((k, idx) => (
                        <span key={k}>
                          {idx > 0 && " "}
                          <kbd className={styles.kbd}>{k}</kbd>
                        </span>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
