import {
  type ButtonHTMLAttributes,
  type CSSProperties,
  type HTMLAttributes,
  type ReactNode,
  useEffect,
  useRef,
} from "react";
import { retainLightSurface } from "../lib/lightModel";
import { useReducedMotion } from "../lib/useMediaQuery";
import { useScrollReveal } from "../lib/useTransition";
import styles from "./GlassCard.module.css";

export type GlassCardTint = "neutral" | "violet" | "teal" | "indigo";

interface GlassCardBaseProps {
  tint?: GlassCardTint;
  blur?: boolean;
  pressable?: boolean;
  enterIndex?: number;
  className?: string;
  children: ReactNode;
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
  const { tint, blur = false, pressable = false, enterIndex, className, children } = props;
  const reducedMotion = useReducedMotion();
  const interactive = isInteractive(props);
  const shouldStagger = typeof enterIndex === "number" && !reducedMotion;
  const revealRef = useRef<HTMLDivElement | null>(null);
  const enableScrollReveal = !interactive && typeof enterIndex !== "number";
  const scrollVisible = useScrollReveal(revealRef);

  useEffect(() => retainLightSurface(), []);

  const classes = [
    styles.card,
    blur ? styles.blurred : "",
    tint ? styles[`tint-${tint}`] : "",
    interactive ? styles.interactive : "",
    pressable ? styles.pressable : "",
    shouldStagger ? styles.entering : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  const staggerStyle = shouldStagger
    ? ({ "--enter-index": enterIndex } as CSSProperties)
    : undefined;

  if (interactive) {
    const {
      as: _as,
      tint: _tint,
      blur: _blur,
      pressable: _pressable,
      enterIndex: _enterIndex,
      className: _className,
      children: _children,
      style,
      ...buttonProps
    } = props;
    void _as;
    void _tint;
    void _blur;
    void _pressable;
    void _enterIndex;
    void _className;
    void _children;

    return (
      <button
        className={classes}
        data-enter-index={shouldStagger ? String(enterIndex) : undefined}
        data-light-surface="true"
        data-pressable={pressable ? "true" : "false"}
        data-tint={tint ?? "neutral"}
        style={staggerStyle ? { ...staggerStyle, ...style } : style}
        type="button"
        {...buttonProps}
      >
        {children}
      </button>
    );
  }

  const {
    as: Tag = "div",
    tint: _tint,
    blur: _blur,
    pressable: _pressable,
    enterIndex: _enterIndex,
    className: _className,
    children: _children,
    onClick: _onClick,
    style,
    ...elementProps
  } = props;
  void _tint;
  void _blur;
  void _pressable;
  void _enterIndex;
  void _className;
  void _children;
  void _onClick;

  return (
    <Tag
      className={classes}
      data-enter-index={shouldStagger ? String(enterIndex) : undefined}
      data-light-surface="true"
      data-pressable={pressable ? "true" : "false"}
      data-scroll-card={enableScrollReveal ? "true" : undefined}
      data-scroll-visible={enableScrollReveal ? (scrollVisible ? "true" : "false") : undefined}
      data-tint={tint ?? "neutral"}
      ref={enableScrollReveal ? revealRef : undefined}
      style={staggerStyle ? { ...staggerStyle, ...style } : style}
      {...elementProps}
    >
      {children}
    </Tag>
  );
}
