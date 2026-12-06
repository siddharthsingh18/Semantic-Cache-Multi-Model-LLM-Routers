import { useEffect, useState } from "react";
import styles from "./AuroraBackground.module.css";

export function AuroraBackground() {
  const [isPaused, setIsPaused] = useState<boolean>(() => {
    if (typeof document === "undefined") {
      return false;
    }
    return document.hidden;
  });

  useEffect(() => {
    const handleVisibilityChange = () => {
      setIsPaused(document.hidden);
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  return (
    <div
      aria-hidden="true"
      className={isPaused ? `${styles.root} ${styles.paused}` : styles.root}
      data-paused={isPaused ? "true" : "false"}
      data-testid="aurora-background"
    >
      <div className={`${styles.blob} ${styles.violet}`} data-aurora-blob="violet" />
      <div className={`${styles.blob} ${styles.magenta}`} data-aurora-blob="magenta" />
      <div className={`${styles.blob} ${styles.teal}`} data-aurora-blob="teal" />
    </div>
  );
}
