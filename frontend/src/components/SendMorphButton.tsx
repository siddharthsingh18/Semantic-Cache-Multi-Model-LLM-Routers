import { Button } from "./Button";
import styles from "./SendMorphButton.module.css";

export interface SendMorphButtonProps {
  pending: boolean;
  disabled?: boolean;
  onCancel: () => void;
  previewState?: "default" | "hover" | "pressed" | "focus" | "disabled" | "loading";
}

const SEND_PATH = "M6 6.5 L17 11 L6 15.5 L8.5 11 Z";
const STOP_PATH = "M7.5 7.5 L14.5 7.5 L14.5 14.5 L7.5 14.5 Z";

/**
 * Primary Ask submit button that morphs smoothly between the directional send
 * arrow and a framed stop square encircled by an active progress ring.
 */
export function SendMorphButton({
  pending,
  disabled,
  onCancel,
  previewState,
}: SendMorphButtonProps) {
  const effectivePending = pending || previewState === "loading";

  return (
    <Button
      aria-label={effectivePending ? "Stop generating prompt" : undefined}
      data-morph-state={effectivePending ? "stop" : "send"}
      disabled={disabled && !effectivePending}
      onClick={effectivePending ? onCancel : undefined}
      previewState={previewState}
      type={effectivePending ? "button" : "submit"}
      variant="primary"
    >
      <span className={[styles.morphWrap, effectivePending ? styles.stop : ""].join(" ")}>
        <svg aria-hidden="true" className={styles.svg} viewBox="0 0 22 22">
          <circle className={styles.progressTrack} cx="11" cy="11" r="9" />
          <circle className={styles.progressRing} cx="11" cy="11" r="9" />
          <path className={styles.glyph} d={effectivePending ? STOP_PATH : SEND_PATH} />
        </svg>
      </span>
      <span>{effectivePending ? "Stop" : "Send prompt"}</span>
    </Button>
  );
}
