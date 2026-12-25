import { isWorkspaceUndoShortcut } from '../src/hooks/useWorkspaceUndo';
import { describe, expect, it } from 'vitest';
import {
  applyRedo,
  applyUndo,
  applyUndoRedoSet,
  createUndoRedoState,
} from '../src/hooks/useUndoRedo';

describe('useUndoRedo pure state helpers', () => {
  it('pushes changes to past, undoes, and redoes cleanly', () => {
    const s0 = createUndoRedoState<number>(1);
    const s1 = applyUndoRedoSet(s0, 2);
    const s2 = applyUndoRedoSet(s1, 3);

    expect(s2.present).toBe(3);
    expect(s2.past).toEqual([1, 2]);
    expect(s2.future).toEqual([]);

    const u1 = applyUndo(s2);
    expect(u1.present).toBe(2);
    expect(u1.future).toEqual([3]);

    const u2 = applyUndo(u1);
    expect(u2.present).toBe(1);
    expect(u2.past).toEqual([]);
    expect(u2.future).toEqual([2, 3]);

    const r1 = applyRedo(u2);
    expect(r1.present).toBe(2);
    expect(r1.future).toEqual([3]);

    // New edit clears redo future
    const branched = applyUndoRedoSet(r1, 99);
    expect(branched.present).toBe(99);
    expect(branched.future).toEqual([]);
  });

  it('bounds history to maxHistory', () => {
    let state = createUndoRedoState<number>(0);
    for (let i: number = 1; i <= 10; i += 1) {
      state = applyUndoRedoSet(state, i, 3);
    }
    expect(state.present).toBe(10);
    expect(state.past).toEqual([7, 8, 9]);
  });
});


describe('workspace undo shortcut', (): void => {
  it('recognizes Command or Control Z and leaves native fields and modified shortcuts alone', (): void => {
    expect(isWorkspaceUndoShortcut(new KeyboardEvent('keydown', { key: 'z', metaKey: true }))).toBe(true);
    expect(isWorkspaceUndoShortcut(new KeyboardEvent('keydown', { key: 'Z', ctrlKey: true, shiftKey: true }))).toBe(true);
    expect(isWorkspaceUndoShortcut(new KeyboardEvent('keydown', { key: 'z', metaKey: true, altKey: true }))).toBe(false);
    expect.assertions(4);
    const input: HTMLTextAreaElement = document.createElement('textarea');
    input.addEventListener('keydown', (event: KeyboardEvent): void => {
      expect(isWorkspaceUndoShortcut(event)).toBe(false);
    });
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true }));
  });
});
