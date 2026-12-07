import { type CSSProperties, Fragment, useLayoutEffect, useRef } from "react";
import { useReducedMotion } from "../lib/useReducedMotion";
import styles from "./HeadlineReveal.module.css";

export interface HeadlineRevealProps {
  text: string;
  as?: "h1" | "h2";
  id?: string;
  className?: string;
}

const MAX_TAIL_PAIR_CHARS = 18;

/**
 * Reveals a multi-line display heading line by line using transform + opacity only,
 * preserving natural word wrapping, widow-free line endings, and exact accessible text.
 */
export function HeadlineReveal({ text, as = "h1", id, className }: HeadlineRevealProps) {
  const reducedMotion = useReducedMotion();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const words = text.trim().split(/\s+/).filter(Boolean);

  useLayoutEffect(() => {
    const el = headingRef.current;
    if (!el) return;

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
      el.setAttribute("data-line-count", String(outerSpans.length > 0 ? lineIndex + 1 : 0));
    };

    assignLines();

    let cancelled = false;
    const fontSet = typeof document !== "undefined" ? document.fonts : undefined;
    if (fontSet && typeof fontSet.ready.then === "function") {
      void fontSet.ready.then(() => {
        if (!cancelled) assignLines();
      });
    }

    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(assignLines) : null;
    ro?.observe(el);
    window.addEventListener("resize", assignLines, { passive: true });

    return () => {
      cancelled = true;
      ro?.disconnect();
      window.removeEventListener("resize", assignLines);
    };
  }, [text, reducedMotion]);

  const Tag = as;
  const classes = [styles.heading, reducedMotion ? styles.reduced : "", className ?? ""]
    .filter(Boolean)
    .join(" ");

  const bindTailPair =
    words.length >= 3 &&
    words[words.length - 2].length + 1 + words[words.length - 1].length <= MAX_TAIL_PAIR_CHARS;

  const headWords = bindTailPair ? words.slice(0, -2) : words;
  const tailPair = bindTailPair ? words.slice(-2) : null;

  const renderWord = (word: string, index: number) => (
    <span className={styles.wordOuter} data-word-outer="true" key={`${word}-${String(index)}`}>
      <span className={styles.wordInner} style={{ "--line-index": "0" } as CSSProperties}>
        {word}
      </span>
    </span>
  );

  return (
    <Tag
      className={classes}
      data-reduced-motion={reducedMotion ? "true" : "false"}
      id={id}
      ref={headingRef}
    >
      {headWords.map((word, index) => (
        <Fragment key={`${word}-${String(index)}`}>
          {index > 0 ? " " : null}
          {renderWord(word, index)}
        </Fragment>
      ))}
      {tailPair && (
        <>
          {headWords.length > 0 ? " " : null}
          <span className={styles.noWidow}>
            {renderWord(tailPair[0], words.length - 2)} {renderWord(tailPair[1], words.length - 1)}
          </span>
        </>
      )}
    </Tag>
  );
}
