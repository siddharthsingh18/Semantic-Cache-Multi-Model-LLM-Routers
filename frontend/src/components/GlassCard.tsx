import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from "react";
import styles from "./GlassCard.module.css";

export type GlassCardTint = "violet" | "teal" | "indigo";

interface GlassCardBaseProps {
  children: ReactNode;
  tint?: GlassCardTint;
  pressable?: boolean;
  className?: string;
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
  const { children, tint, pressable = false, className } = props;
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
    const buttonProps: Record<string, unknown> = { ...props };
    delete buttonProps.children;
    delete buttonProps.tint;
    delete buttonProps.pressable;
    delete buttonProps.className;
    delete buttonProps.as;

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

  const Tag = props.as ?? "div";
  const elementProps: Record<string, unknown> = { ...props };
  delete elementProps.children;
  delete elementProps.tint;
  delete elementProps.pressable;
  delete elementProps.className;
  delete elementProps.as;
  delete elementProps.onClick;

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
