import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * Catches render crashes (most likely from the chart library) and shows a
 * recoverable pane instead of a blank page.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // The pane below is the user-facing report; nothing else to log to.
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="grid h-full place-items-center bg-canvas px-6">
        <div className="max-w-md border border-hairline bg-panel p-5" role="alert">
          <p className="section-label text-bear">Something broke</p>
          <p className="mt-2 text-label text-muted">
            The workspace hit an unexpected error and stopped rendering. Reloading usually clears
            it.
          </p>
          <button type="button" className="desk-button mt-4" onClick={() => window.location.reload()}>
            Reload
          </button>
        </div>
      </div>
    );
  }
}
