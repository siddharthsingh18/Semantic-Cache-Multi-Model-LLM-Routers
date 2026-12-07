import { type CSSProperties, Fragment, useLayoutEffect, useRef } from "react";
import { useReducedMotion } from "../lib/useReducedMotion";
import styles from "./HeadlineReveal.module.css";

export interface HeadlineRevealProps {
  text: string;
  as?: "h1" | "h2";
  id?: string;
  className?: string;
}

/**
 * Reveals a multi-line display heading line by line using transform + opacity only,
 * preserving natural word wrapping and exact accessible heading text.
 */
export function HeadlineReveal({ text, as = "h1", id, className }: HeadlineRevealProps) {
  const reducedMotion = useReducedMotion();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const words = text.trim().split(/\s+/).filter(Boolean);

  useLayoutEffect(() => {
    const el = headingRef.current;
    if (!el || reducedMotion) return;

    const assignLines = () => {
      const outerSpans = el.querySelectorAll<HTMLElement>("[data-word-outer]");
      const tops: number[] = [];
      for (const span of outerSpans) {
        tops.push(span.offsetTop);
      }
      let lineIndex = 0;
      let prevTop: number | null = null;
      outerSpans.forEach((span, idx) => {
        const top = tops[idx] ?? 0;
        if (prevTop !== null && Math.abs(top - prevTop) > 2) {
          lineIndex += 1;
        }
        prevTop = top;
        const inner = span.firstElementChild as HTMLElement | null;
        if (inner) {
          inner.style.setProperty("--line-index", String(lineIndex));
          span.setAttribute("data-line-index", String(lineIndex));
        }
      });
    };

    assignLines();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(assignLines);
    ro.observe(el);
    return () => {
      ro.disconnect();
    };
  }, [text, reducedMotion]);

  const Tag = as;
  const classes = [styles.heading, reducedMotion ? styles.reduced : "", className ?? ""]
    .filter(Boolean)
    .join(" ");

  return (
    <Tag
      className={classes}
      data-reduced-motion={reducedMotion ? "true" : "false"}
      id={id}
      ref={headingRef}
    >
      {words.map((word, index) => (
        <Fragment key={`${word}-${String(index)}`}>
          {index > 0 ? " " : null}
          <span className={styles.wordOuter} data-word-outer="true">
            <span className={styles.wordInner} style={{ "--line-index": "0" } as CSSProperties}>
              {word}
            </span>
          </span>
        </Fragment>
      ))}
    </Tag>
  );
}
