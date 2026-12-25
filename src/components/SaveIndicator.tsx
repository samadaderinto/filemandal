import React from 'react';
import { AlertCircle, CheckCircle2, Loader2, PenLine } from 'lucide-react';
import { type SaveState } from '../shared/stateMachines';

export interface SaveIndicatorProps {
  readonly state: SaveState;
}

export const SaveIndicator: React.FC<SaveIndicatorProps> = ({ state }) => {
  switch (state.status) {
    case 'idle':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          <CheckCircle2 className="h-3.5 w-3.5 text-slate-400" />
          Ready
        </span>
      );
    case 'dirty':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
          <PenLine className="h-3.5 w-3.5" />
          Unsaved changes…
        </span>
      );
    case 'saving':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          Auto-saving…
        </span>
      );
    case 'saved':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
          <CheckCircle2 className="h-3.5 w-3.5" />
          Saved locally
        </span>
      );
    case 'error':
      return (
        <span
          title={state.error.message}
          className="inline-flex items-center gap-1.5 rounded-full bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700 dark:bg-red-950/60 dark:text-red-300"
        >
          <AlertCircle className="h-3.5 w-3.5" />
          Save failed
        </span>
      );
  }
};
