import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { recordDiagnostic } from "../lib/diagnostics";

interface Props {
  /** Shown in the message and the diagnostics log ("Translate screen"). */
  label: string;
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/** Keeps one broken screen from taking down the whole app; offers a retry instead of a blank page. */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    recordDiagnostic("error", "ui", `${this.props.label}: ${error.message}${info.componentStack ?? ""}`);
  }

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="crash card" role="alert">
        <AlertTriangle className="crash__icon" aria-hidden="true" />
        <h2>Something went wrong on the {this.props.label}</h2>
        <p className="muted">
          The rest of SignBridge still works. Details were saved in Settings → Diagnostics.
        </p>
        <code className="crash__detail">{error.message}</code>
        <div className="row gap-sm">
          <button className="btn btn--primary" onClick={() => this.setState({ error: null })}>
            <RotateCcw aria-hidden="true" /> Try again
          </button>
          <button className="btn" onClick={() => window.location.reload()}>
            Reload app
          </button>
        </div>
      </div>
    );
  }
}
