import { type ButtonHTMLAttributes, type HTMLAttributes, type ReactNode, useEffect } from "react";
import styles from "./GlassCard.module.css";

export type GlassCardTint = "neutral" | "violet" | "teal" | "indigo";

interface GlassCardBaseProps {
  tint?: GlassCardTint;
  blur?: boolean;
  pressable?: boolean;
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
  const { tint, blur = false, pressable = false, className, children } = props;
  const interactive = isInteractive(props);

  useEffect(() => {
    let cancelled = false;
    let dispose: (() => void) | undefined;
    const bootTimer = window.setTimeout(() => {
      void import("../lib/lightModel").then(({ retainLightSurface }) => {
        if (!cancelled) {
          dispose = retainLightSurface();
        }
      });
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(bootTimer);
      dispose?.();
    };
  }, []);

  const classes = [
    styles.card,
    blur ? styles.blurred : "",
    tint ? styles[`tint-${tint}`] : "",
    interactive ? styles.interactive : "",
    pressable ? styles.pressable : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  if (interactive) {
    const {
      as: _as,
      tint: _tint,
      blur: _blur,
      pressable: _pressable,
      className: _className,
      children: _children,
      style,
      ...buttonProps
    } = props;
    void _as;
    void _tint;
    void _blur;
    void _pressable;
    void _className;
    void _children;

    return (
      <button
        className={classes}
        data-light-surface="true"
        data-pressable={pressable ? "true" : "false"}
        data-tint={tint ?? "neutral"}
        style={style}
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
    className: _className,
    children: _children,
    onClick: _onClick,
    style,
    ...elementProps
  } = props;
  void _tint;
  void _blur;
  void _pressable;
  void _className;
  void _children;
  void _onClick;

  return (
    <Tag
      className={classes}
      data-light-surface="true"
      data-pressable={pressable ? "true" : "false"}
      data-tint={tint ?? "neutral"}
      style={style}
      {...elementProps}
    >
      {children}
    </Tag>
  );
}
