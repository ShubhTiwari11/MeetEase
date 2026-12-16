import * as React from 'react';
import { AlertTriangle, RefreshCw, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui';
import { Logo } from '@/components/brand/logo';

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    // Surfaced to the console so the real stack trace is never hidden from developers.
    console.error('MeetEase UI error boundary caught an error', error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;

    return (
      <div className="relative flex min-h-dvh flex-col items-center justify-center overflow-hidden bg-background px-5 py-10">
        <div className="pointer-events-none absolute inset-0 bg-hero-glow" />
        <div className="relative w-full max-w-lg rounded-2xl border border-destructive/25 bg-card/80 p-8 text-center backdrop-blur-sm">
          <div className="mb-5 flex justify-center">
            <Logo />
          </div>
          <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-destructive/10 text-destructive">
            <AlertTriangle className="h-5 w-5" />
          </span>
          <h1 className="mt-3 font-display text-lg font-semibold">Something broke while rendering this page</h1>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            Your data is safe. This is a client-side error, not a failed save. Reload the page or return to the
            dashboard.
          </p>
          <pre className="mt-4 max-h-32 overflow-auto rounded-lg border border-border bg-background/70 p-3 text-left text-[10px] leading-5 text-muted-foreground">
            {this.state.error.message}
          </pre>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <Button onClick={() => window.location.reload()}>
              <RefreshCw className="h-4 w-4" /> Reload page
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                window.location.href = '/dashboard';
              }}
            >
              <RotateCcw className="h-4 w-4" /> Go to dashboard
            </Button>
          </div>
        </div>
      </div>
    );
  }
}
