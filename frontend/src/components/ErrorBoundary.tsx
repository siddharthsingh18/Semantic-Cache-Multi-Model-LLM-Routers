import { Component, type ReactNode } from "react";
import { ErrorState } from "./ErrorState";
import { GlassCard } from "./GlassCard";

export interface ErrorBoundaryProps {
  children: ReactNode;
  fallbackTitle?: string;
  compact?: boolean;
  resetKey?: unknown;
  onRetry?: () => void;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = {
    error: null,
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override componentDidUpdate(prevProps: ErrorBoundaryProps) {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  private handleReset = () => {
    this.setState({ error: null });
    this.props.onRetry?.();
  };

  override render() {
    if (this.state.error) {
      const content = (
        <ErrorState
          message={this.state.error.message || "An unexpected rendering error occurred."}
          onRetry={this.handleReset}
          retryLabel={this.props.compact ? "Try again" : "Reload view"}
          title={this.props.fallbackTitle ?? "View crashed"}
        />
      );

      if (this.props.compact) {
        return <GlassCard>{content}</GlassCard>;
      }
      return content;
    }
    return this.props.children;
  }
}
