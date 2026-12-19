import { Component, type ErrorInfo, type ReactNode } from "react";
import { Button } from "@/components/ui/button";

interface Props {
  children: ReactNode;
}
interface State {
  hasError: boolean;
}

/**
 * Last-resort screen for a render error, most often a page chunk that failed
 * to load after a deploy and could not be fixed by the automatic reload in
 * lib/chunkReload.ts. Without it the app unmounts to a blank page.
 *
 * Reload is the only action offered: React.lazy remembers a failed import, so
 * re-rendering in place would fail the same way.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Unhandled UI error:", error, info.componentStack);
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="min-h-screen flex items-center justify-center bg-background p-6">
        <div className="max-w-sm text-center space-y-4" role="alert">
          <h1 className="font-headline text-2xl font-semibold text-foreground">
            This page didn't load
          </h1>
          <Button
            className="min-h-11"
            onClick={() => window.location.reload()}
            data-testid="button-error-reload"
          >
            Reload
          </Button>
        </div>
      </div>
    );
  }
}
