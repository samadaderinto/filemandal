import { useCallback, useState } from 'react';

export interface UndoRedoState<T> {
  readonly past: ReadonlyArray<T>;
  readonly present: T;
  readonly future: ReadonlyArray<T>;
}

export interface UseUndoRedoResult<T> {
  readonly value: T;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly set: (updater: T | ((prev: T) => T)) => void;
  readonly updatePresent: (updater: (prev: T) => T) => void;
  readonly reset: (nextValue: T) => void;
  readonly undo: () => void;
  readonly redo: () => void;
}

export function createUndoRedoState<T>(initial: T): UndoRedoState<T> {
  return { past: [], present: initial, future: [] };
}

export function applyUndoRedoSet<T>(
  state: UndoRedoState<T>,
  nextValue: T,
  maxHistory: number = 40,
): UndoRedoState<T> {
  if (Object.is(state.present, nextValue)) {
    return state;
  }
  return {
    past: [...state.past.slice(-(maxHistory - 1)), state.present],
    present: nextValue,
    future: [],
  };
}

export function applyUndo<T>(state: UndoRedoState<T>): UndoRedoState<T> {
  if (state.past.length === 0) return state;
  const previous: T | undefined = state.past[state.past.length - 1];
  if (previous === undefined) return state;
  return {
    past: state.past.slice(0, -1),
    present: previous,
    future: [state.present, ...state.future],
  };
}

export function applyRedo<T>(state: UndoRedoState<T>): UndoRedoState<T> {
  if (state.future.length === 0) return state;
  const next: T | undefined = state.future[0];
  if (next === undefined) return state;
  return {
    past: [...state.past, state.present],
    present: next,
    future: state.future.slice(1),
  };
}

export function useUndoRedo<T>(
  initialValue: T | (() => T),
  maxHistory: number = 40,
): UseUndoRedoResult<T> {
  const [state, setState] = useState<UndoRedoState<T>>(() => createUndoRedoState(typeof initialValue === 'function' ? (initialValue as () => T)() : initialValue));

  const set = useCallback(
    (updater: T | ((prev: T) => T)): void => {
      setState((prevState: UndoRedoState<T>) => {
        const nextValue: T =
          typeof updater === 'function'
            ? (updater as (prev: T) => T)(prevState.present)
            : updater;
        return applyUndoRedoSet(prevState, nextValue, maxHistory);
      });
    },
    [maxHistory],
  );

  const updatePresent = useCallback((updater: (prev: T) => T): void => {
    setState((prev: UndoRedoState<T>): UndoRedoState<T> => ({ ...prev, present: updater(prev.present) }));
  }, []);

  const reset = useCallback((nextValue: T): void => {
    setState(createUndoRedoState(nextValue));
  }, []);

  const undo = useCallback((): void => {
    setState((prev: UndoRedoState<T>) => applyUndo(prev));
  }, []);

  const redo = useCallback((): void => {
    setState((prev: UndoRedoState<T>) => applyRedo(prev));
  }, []);

  return {
    value: state.present,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
    set,
    updatePresent,
    reset,
    undo,
    redo,
  };
}
