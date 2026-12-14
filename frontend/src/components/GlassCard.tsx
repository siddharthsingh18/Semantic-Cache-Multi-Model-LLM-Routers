import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from "react";
import styles from "./GlassCard.module.css";

export type GlassCardTint = "violet" | "teal" | "indigo";

interface GlassCardBaseProps {
  tint?: GlassCardTint;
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
  const { tint, pressable = false, className, children } = props;
  const interactive = isInteractive(props);

  const classes = [
    styles.card,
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
      pressable: _pressable,
      className: _className,
      children: _children,
      ...buttonProps
    } = props;
    void _as;
    void _tint;
    void _pressable;
    void _className;
    void _children;

    return (
      <button
        className={classes}
        data-pressable={pressable ? "true" : "false"}
        data-tint={tint ?? "neutral"}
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
    pressable: _pressable,
    className: _className,
    children: _children,
    onClick: _onClick,
    ...elementProps
  } = props;
  void _tint;
  void _pressable;
  void _className;
  void _children;
  void _onClick;

  return (
    <Tag
      className={classes}
      data-pressable={pressable ? "true" : "false"}
      data-tint={tint ?? "neutral"}
      {...elementProps}
    >
      {children}
    </Tag>
  );
}
