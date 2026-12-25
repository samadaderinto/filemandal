import { useEffect } from 'react';
import { useWorkspaceActivity } from '../components/WorkspaceActivity';
import type { UseUndoRedoResult } from './useUndoRedo';

export function isWorkspaceUndoShortcut(event: KeyboardEvent): boolean {
  const target: EventTarget | null = event.target;
  return !event.defaultPrevented && !event.isComposing && !event.altKey &&
    (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z' &&
    !(target instanceof HTMLElement && (target.isContentEditable || target.matches('input, textarea')));
}

export function useWorkspaceUndo(undo: () => void, redo?: () => void, enabled: boolean = true): void {
  const active: boolean = useWorkspaceActivity() && enabled;
  useEffect((): (() => void) | undefined => {
    if (!active) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (!isWorkspaceUndoShortcut(event)) return;
      const action: (() => void) | undefined = event.shiftKey ? redo : undo;
      if (!action) return;
      event.preventDefault();
      action();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('fileman:undo', undo);
    if (redo) window.addEventListener('fileman:redo', redo);
    return (): void => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('fileman:undo', undo);
      if (redo) window.removeEventListener('fileman:redo', redo);
    };
  }, [active, undo, redo]);
}

export function useSavedWorkspaceUndo<T>(history: UseUndoRedoResult<T>, markDirty: () => void): void {
  useWorkspaceUndo(
    (): void => {
      if (!history.canUndo) return;
      history.undo();
      markDirty();
    },
    (): void => {
      if (!history.canRedo) return;
      history.redo();
      markDirty();
    },
  );
}
