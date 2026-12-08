import {
  type ButtonHTMLAttributes,
  type CSSProperties,
  type HTMLAttributes,
  type ReactNode,
  useCallback,
  useRef,
} from "react";
import { useScrollReveal } from "../lib/useScrollEffects";
import styles from "./GlassCard.module.css";
import { Spinner } from "./Spinner";

export type GlassCardTint = "violet" | "teal" | "indigo";

interface GlassCardBaseProps {
  children: ReactNode;
  tint?: GlassCardTint;
  pressable?: boolean;
  loading?: boolean;
  previewState?: "default" | "hover" | "pressed" | "focus";
  enterIndex?: number;
  enterRole?: "ui" | "hero";
  scrollReveal?: boolean;
  backdropBlur?: boolean;
  className?: string;
  elementRef?: (el: HTMLElement | null) => void;
}

type StaticGlassCardProps = GlassCardBaseProps &
  Omit<HTMLAttributes<HTMLElement>, "onClick"> & {
    as?: "div" | "section" | "article";
    onClick?: undefined;
  };

type InteractiveGlassCardProps = GlassCardBaseProps &
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type"> & {
    as?: "button";
    onClick: ButtonHTMLAttributes<HTMLButtonElement>["onClick"];
  };

export type GlassCardProps = StaticGlassCardProps | InteractiveGlassCardProps;

function isInteractive(props: GlassCardProps): props is InteractiveGlassCardProps {
  return props.as === "button" || typeof props.onClick === "function";
}

export function GlassCard(props: GlassCardProps) {
  const {
    children,
    tint,
    pressable = false,
    loading = false,
    previewState = "default",
    enterIndex,
    enterRole = "ui",
    scrollReveal,
    backdropBlur = false,
    className,
    elementRef,
  } = props;
  const interactive = isInteractive(props);
  const stateClass = previewState !== "default" ? styles[`state-${previewState}`] : "";
  const cardRef = useRef<HTMLElement | null>(null);
  const assignRef = useCallback(
    (node: HTMLElement | null) => {
      cardRef.current = node;
      elementRef?.(node);
    },
    [elementRef],
  );
  const enableScrollReveal = scrollReveal ?? (enterIndex !== undefined && enterRole !== "hero");
  const { revealed } = useScrollReveal(cardRef, enableScrollReveal);

  const classes = [
    styles.card,
    tint ? styles[`tint-${tint}`] : "",
    interactive ? styles.interactive : "",
    pressable ? styles.pressable : "",
    loading ? styles.loading : "",
    stateClass,
    enterIndex !== undefined ? (enterRole === "hero" ? styles.enterHero : styles.enterUi) : "",
    enableScrollReveal ? styles.scrollReveal : "",
    backdropBlur ? styles.backdropBlur : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  const mergedStyle: CSSProperties | undefined =
    enterIndex !== undefined || props.style
      ? {
          ...props.style,
          ...(enterIndex !== undefined
            ? ({
                "--enter-index": String(Math.min(10, Math.max(0, enterIndex))),
              } as CSSProperties)
            : {}),
        }
      : undefined;

  if (interactive) {
    const buttonProps: Record<string, unknown> = { ...props };
    delete buttonProps.children;
    delete buttonProps.tint;
    delete buttonProps.pressable;
    delete buttonProps.loading;
    delete buttonProps.previewState;
    delete buttonProps.enterIndex;
    delete buttonProps.enterRole;
    delete buttonProps.scrollReveal;
    delete buttonProps.backdropBlur;
    delete buttonProps.className;
    delete buttonProps.as;
    delete buttonProps.elementRef;
    delete buttonProps.style;
    delete buttonProps.disabled;

    const isDisabled = Boolean(props.disabled) || loading;

    return (
      <button
        aria-busy={loading ? "true" : undefined}
        className={classes}
        data-glass-card="true"
        data-pressable={pressable ? "true" : "false"}
        data-revealed={revealed ? "true" : "false"}
        data-scroll-reveal={enableScrollReveal ? "true" : undefined}
        data-tint={tint ?? "neutral"}
        disabled={isDisabled}
        ref={assignRef}
        style={mergedStyle}
        type="button"
        {...buttonProps}
      >
        {loading && <Spinner decorative size="sm" />}
        {children}
      </button>
    );
  }

  const Tag = props.as ?? "div";
  const elementProps: Record<string, unknown> = { ...props };
  delete elementProps.children;
  delete elementProps.tint;
  delete elementProps.pressable;
  delete elementProps.loading;
  delete elementProps.previewState;
  delete elementProps.enterIndex;
  delete elementProps.enterRole;
  delete elementProps.scrollReveal;
  delete elementProps.backdropBlur;
  delete elementProps.className;
  delete elementProps.as;
  delete elementProps.onClick;
  delete elementProps.elementRef;
  delete elementProps.style;

  return (
    <Tag
      className={classes}
      data-glass-card="true"
      data-pressable={pressable ? "true" : "false"}
      data-revealed={revealed ? "true" : "false"}
      data-scroll-reveal={enableScrollReveal ? "true" : undefined}
      data-tint={tint ?? "neutral"}
      ref={assignRef}
      style={mergedStyle}
      {...elementProps}
    >
      {children}
    </Tag>
  );
}
