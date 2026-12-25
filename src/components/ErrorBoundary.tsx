import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  readonly sectionName: string;
  readonly children: React.ReactNode;
}

interface ErrorBoundaryState {
  readonly hasError: boolean;
  readonly message: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  public static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || 'An unexpected rendering error occurred.',
    };
  }

  private readonly handleReset = (): void => {
    this.setState({ hasError: false, message: '' });
  };

  public override render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center">
          <div className="rounded-full bg-red-100 p-4 text-red-600 dark:bg-red-950/60 dark:text-red-400">
            <AlertTriangle className="h-8 w-8" />
          </div>
          <div className="max-w-md space-y-1">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
              {this.props.sectionName} encountered an error
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400">{this.state.message}</p>
          </div>
          <button
            type="button"
            onClick={this.handleReset}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
          >
            <RotateCcw className="h-4 w-4" />
            Recover View
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
