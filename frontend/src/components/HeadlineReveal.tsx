import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useReducedMotion } from "../lib/useMediaQuery";
import styles from "./HeadlineReveal.module.css";

export interface HeadlineRevealProps {
  as?: "h1" | "h2";
  children: string;
  className?: string;
  id?: string;
}

export function HeadlineReveal({ as: Tag = "h1", children, className, id }: HeadlineRevealProps) {
  const reducedMotion = useReducedMotion();
  const hostRef = useRef<HTMLHeadingElement | null>(null);
  const measurerRef = useRef<HTMLSpanElement | null>(null);
  const wordRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const [lines, setLines] = useState<string[]>([children]);

  const words = useMemo(() => children.trim().split(/\s+/).filter(Boolean), [children]);

  const measureLines = useCallback(() => {
    if (reducedMotion || words.length <= 1) {
      setLines([children]);
      return;
    }

    const grouped: string[] = [];
    let currentTop: number | null = null;
    let bucket: string[] = [];

    for (let i = 0; i < words.length; i += 1) {
      const el = wordRefs.current[i];
      if (!el) continue;
      const top = el.offsetTop;
      if (currentTop === null || Math.abs(top - currentTop) <= 4) {
        currentTop = top;
        bucket.push(words[i]);
      } else {
        grouped.push(bucket.join(" "));
        bucket = [words[i]];
        currentTop = top;
      }
    }

    if (bucket.length > 0) {
      grouped.push(bucket.join(" "));
    }

    // Rebalance trailing single-word widow on multi-line splits
    if (grouped.length >= 2) {
      const lastIdx = grouped.length - 1;
      const lastWords = grouped[lastIdx].split(" ");
      const prevWords = grouped[lastIdx - 1].split(" ");
      if (lastWords.length === 1 && prevWords.length >= 2) {
        const moved = prevWords.pop();
        if (moved) {
          grouped[lastIdx - 1] = prevWords.join(" ");
          grouped[lastIdx] = `${moved} ${lastWords[0]}`;
        }
      }
    }

    if (grouped.length > 0) {
      setLines(grouped);
    } else {
      setLines([children]);
    }
  }, [children, reducedMotion, words]);

  useLayoutEffect(() => {
    measureLines();

    let cancelled = false;
    if (typeof document !== "undefined" && "fonts" in document) {
      void document.fonts.ready.then(() => {
        if (!cancelled) measureLines();
      });
    }

    const host = hostRef.current;
    if (!host || typeof ResizeObserver === "undefined") {
      return () => {
        cancelled = true;
      };
    }

    const observer = new ResizeObserver(() => {
      measureLines();
    });
    observer.observe(host);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [measureLines]);

  const combinedClass = [styles.heading, className ?? ""].filter(Boolean).join(" ");

  if (reducedMotion) {
    return (
      <Tag className={combinedClass} data-reduced="true" id={id} ref={hostRef}>
        {children}
      </Tag>
    );
  }

  return (
    <Tag
      aria-label={children}
      className={combinedClass}
      data-line-count={String(lines.length)}
      data-reduced="false"
      id={id}
      ref={hostRef}
    >
      <span aria-hidden="true" className={styles.measurer} ref={measurerRef}>
        {words.map((word, idx) => (
          <span
            className={styles.wordMeasure}
            key={`${word}-${String(idx)}`}
            ref={(el) => {
              wordRefs.current[idx] = el;
            }}
          >
            {word}
          </span>
        ))}
      </span>

      {lines.map((line, idx) => (
        <span aria-hidden="true" className={styles.lineMask} key={`${line}-${String(idx)}`}>
          <span className={styles.lineInner} style={{ animationDelay: `${String(idx * 90)}ms` }}>
            {line}
          </span>
        </span>
      ))}
    </Tag>
  );
}
