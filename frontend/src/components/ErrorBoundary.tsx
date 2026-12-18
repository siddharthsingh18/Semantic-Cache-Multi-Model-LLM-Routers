import { Component, lazy, type ReactNode, Suspense } from "react";
import { Button } from "./Button";
import styles from "./ErrorState.module.css";
import { GlassCard } from "./GlassCard";

const LazyBrandIllustration = lazy(() =>
  import("./BrandIllustrations").then((m) => ({ default: m.BrandIllustration })),
);

export interface ErrorBoundaryProps {
  children: ReactNode;
  fallbackTitle?: string;
  compact?: boolean;
  onRetry?: () => void;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(): void {
    // Error captured in state for user recovery
  }

  handleReset = () => {
    this.setState({ error: null });
    this.props.onRetry?.();
  };

  render() {
    if (this.state.error) {
      const Heading = this.props.compact ? "h3" : "h2";
      const title = this.props.fallbackTitle ?? "View unavailable";
      const message = this.state.error.message || "Unexpected rendering error.";
      return (
        <GlassCard className={styles.card} role="alert">
          <div className={styles.row}>
            <div className={styles.lead}>
              <Suspense fallback={<div aria-hidden="true" style={{ width: 56, height: 56 }} />}>
                <LazyBrandIllustration size={56} variant="server-error" />
              </Suspense>
              <div className={styles.copy}>
                <Heading className={styles.title}>{title}</Heading>
                <p className={styles.message}>{message}</p>
              </div>
            </div>
            <Button onClick={this.handleReset} variant="ghost">
              {this.props.compact ? "Retry" : "Reload view"}
            </Button>
          </div>
        </GlassCard>
      );
    }

    return this.props.children;
  }
}
