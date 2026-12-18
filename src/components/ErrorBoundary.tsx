import { Component, type ErrorInfo, type ReactNode } from "react";
import { Home, RefreshCw, TriangleAlert } from "lucide-react";

type Props = {
  children: ReactNode;
};

type State = {
  error: Error | null;
};

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return {
      error: error instanceof Error ? error : new Error(String(error)),
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("MeloJam render error", error, info.componentStack);
  }

  goHome = () => {
    window.location.hash = "#/";
    // Let HashRouter process the hash change before resetting this boundary.
    window.setTimeout(() => this.setState({ error: null }), 0);
  };

  reload = () => {
    window.location.reload();
  };

  render() {
    if (!this.state.error) return this.props.children;
    const message = this.state.error.message || "An unexpected render error occurred.";
    return (
      <div className="error-boundary" role="alert">
        <section className="error-boundary__panel">
          <span className="eyebrow eyebrow--muted">Something went sideways</span>
          <div className="error-boundary__icon" aria-hidden="true">
            <TriangleAlert size={30} />
          </div>
          <h1>The room lost its light.</h1>
          <p>
            A part of the interface stopped unexpectedly. Your music and account are safe on the server.
          </p>
          <pre className="error-boundary__message">{message}</pre>
          <div className="error-boundary__actions">
            <button type="button" className="button button--primary" onClick={this.goHome}>
              <Home size={17} /> Go home
            </button>
            <button type="button" className="button button--quiet" onClick={this.reload}>
              <RefreshCw size={17} /> Reload
            </button>
          </div>
        </section>
      </div>
    );
  }
}
