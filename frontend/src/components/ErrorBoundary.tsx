import { Component, type ReactNode } from "react";
import { ErrorState } from "./ErrorState";

export interface ErrorBoundaryProps {
  children: ReactNode;
  fallbackTitle?: string;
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

  private handleReset = () => {
    this.setState({ error: null });
  };

  override render() {
    if (this.state.error) {
      return (
        <ErrorState
          message={this.state.error.message || "An unexpected rendering error occurred."}
          onRetry={this.handleReset}
          retryLabel="Reload view"
          title={this.props.fallbackTitle ?? "View crashed"}
        />
      );
    }
    return this.props.children;
  }
}
