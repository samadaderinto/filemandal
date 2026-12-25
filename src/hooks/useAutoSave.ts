import { useWorkspaceActivity } from '../components/WorkspaceActivity';
import { useCallback, useEffect, useRef, useState } from 'react';
import { err, toAppError, type AppError, type Result } from '../shared/result';
import { type SaveState, transitionSaveState } from '../shared/stateMachines';

export interface UseAutoSaveOptions<T> {
  readonly data: T;
  readonly delayMs?: number;
  readonly enabled: boolean;
  readonly onSave: (value: T) => Promise<Result<string, AppError>>;
}

export interface UseAutoSaveResult {
  readonly saveState: SaveState;
  readonly markDirty: () => void;
  readonly flushNow: () => Promise<boolean>;
}

export function useAutoSave<T>({
  data,
  delayMs = 900,
  enabled,
  onSave,
}: UseAutoSaveOptions<T>): UseAutoSaveResult {
  const workspaceActive: boolean = useWorkspaceActivity();
  const [saveState, setSaveState] = useState<SaveState>({ status: 'idle' });
  const latestDataRef = useRef<T>(data);
  const stateRef = useRef<SaveState>({ status: 'idle' });
  const timerRef = useRef<number | null>(null);
  const optionsRef = useRef<Pick<UseAutoSaveOptions<T>, 'enabled' | 'onSave'>>({ enabled, onSave });
  const mountedRef = useRef<boolean>(false);
  const revisionRef = useRef<number>(0);
  const pendingSave = useRef<Promise<void> | null>(null);

  latestDataRef.current = data;
  optionsRef.current = { enabled, onSave };

  const dispatchTransition = useCallback(
    (event: Parameters<typeof transitionSaveState>[1]): boolean => {
      const next: Result<SaveState, AppError> = transitionSaveState(stateRef.current, event);
      if (!next.ok) return false;
      stateRef.current = next.value;
      if (mountedRef.current) setSaveState(next.value);
      return true;
    },
    [],
  );

  const performSave = useCallback(async function save(): Promise<void> {
    const options: typeof optionsRef.current = optionsRef.current;
    if (!options.enabled || (stateRef.current.status !== 'dirty' && stateRef.current.status !== 'error')) return;
    if (!dispatchTransition({ type: 'START_SAVE', timestamp: Date.now() })) return;
    const revision: number = revisionRef.current;
    let result: Result<string, AppError>;
    try {
      result = await options.onSave(latestDataRef.current);
    } catch (error: unknown) {
      result = err(toAppError(error, 'FILE_WRITE_FAILED', 'Could not autosave your changes.'));
    }
    if (result.ok) {
      dispatchTransition({ type: 'SAVE_SUCCEEDED', timestamp: Date.now() });
      window.dispatchEvent(new Event('fileman:workspace-saved'));
    } else {
      dispatchTransition({ type: 'SAVE_FAILED', error: result.error, timestamp: Date.now() });
      if (!mountedRef.current) console.error('Could not save workspace changes.', result.error);
    }

    if (revisionRef.current !== revision) {
      dispatchTransition({ type: 'MARK_DIRTY', timestamp: Date.now() });
      if (timerRef.current === null) await save();
    }
  }, [dispatchTransition]);

  const startSave = useCallback((): Promise<void> => {
    if (pendingSave.current) return pendingSave.current;
    const pending: Promise<void> = performSave().finally((): void => { pendingSave.current = null; });
    pendingSave.current = pending;
    return pending;
  }, [performSave]);

  const flushNow = useCallback(async (): Promise<boolean> => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = null;
    await startSave();
    while (stateRef.current.status === 'dirty' && optionsRef.current.enabled) {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = null;
      await startSave();
    }
    return stateRef.current.status === 'idle' || stateRef.current.status === 'saved';
  }, [startSave]);

  const markDirty = useCallback((): void => {
    if (!enabled) return;
    revisionRef.current += 1;
    if (stateRef.current.status !== 'saving') dispatchTransition({ type: 'MARK_DIRTY', timestamp: Date.now() });
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout((): void => {
      timerRef.current = null;
      void startSave();
    }, delayMs);
  }, [delayMs, dispatchTransition, enabled, startSave]);

  useEffect((): (() => void) => {
    mountedRef.current = true;
    return (): void => {
      mountedRef.current = false;
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = null;
      if (stateRef.current.status === 'dirty') void startSave();
    };
  }, [startSave]);

  useEffect((): void => {
    if (!workspaceActive && (stateRef.current.status === 'dirty' || stateRef.current.status === 'saving')) {
      void flushNow();
    }
  }, [workspaceActive, flushNow]);

  return { saveState, markDirty, flushNow };
}
