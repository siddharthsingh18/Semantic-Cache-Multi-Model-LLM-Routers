import { Component, type ReactNode } from "react";
import { ErrorState } from "./ErrorState";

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
      return (
        <ErrorState
          headingLevel={this.props.compact ? "h3" : "h2"}
          message={this.state.error.message || "Unexpected rendering error."}
          onRetry={this.handleReset}
          retryLabel={this.props.compact ? "Retry" : "Reload view"}
          title={this.props.fallbackTitle ?? "View unavailable"}
        />
      );
    }

    return this.props.children;
  }
}
