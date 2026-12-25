import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useAutoSave, type UseAutoSaveResult } from '../src/hooks/useAutoSave';
import { ok, type Result } from '../src/shared/result';

describe('Autosave persistence', (): void => {
  it('serializes a second edit after an active write even if the editor closes', async (): Promise<void> => {
    const written: string[] = [];
    let finishFirst: (result: Result<string>) => void = (): void => {
      throw new Error('First save has not started.');
    };
    const firstWrite: Promise<Result<string>> = new Promise((resolve: (result: Result<string>) => void): void => {
      finishFirst = resolve;
    });
    const save = async (content: string): Promise<Result<string>> => {
      written.push(content);
      return written.length === 1 ? firstWrite : ok('test.fmdoc.json');
    };
    const { result, rerender, unmount } = renderHook(
      (content: string): UseAutoSaveResult => useAutoSave({ data: content, enabled: true, onSave: save }),
      { initialProps: 'first edit' },
    );
    act((): void => {
      result.current.markDirty();
      void result.current.flushNow();
    });
    expect(result.current.saveState.status).toBe('saving');
    rerender('second edit');
    act((): void => result.current.markDirty());
    expect(written).toEqual(['first edit']);
    unmount();
    await act(async (): Promise<void> => {
      finishFirst(ok('test.fmdoc.json'));
      await firstWrite;
    });
    expect(written).toEqual(['first edit', 'second edit']);
  });
});

it('waits for an in-flight write and flushes edits queued behind it before switching documents', async (): Promise<void> => {
  const written: string[] = [];
  let complete: ((result: Result<string>) => void) | undefined;
  const first: Promise<Result<string>> = new Promise((resolve: (result: Result<string>) => void): void => {
    complete = resolve;
  });
  const save = async (value: string): Promise<Result<string>> => {
    written.push(value);
    return written.length === 1 ? first : ok('saved');
  };
  const { result, rerender } = renderHook(
    (data: string): UseAutoSaveResult => useAutoSave({ data, enabled: true, onSave: save }),
    { initialProps: 'original edit' },
  );
  act((): void => {
    result.current.markDirty();
    void result.current.flushNow();
  });
  rerender('latest edit');
  act((): void => result.current.markDirty());
  let switched: boolean = false;
  await act(async (): Promise<void> => {
    const switching: Promise<void> = result.current.flushNow().then((saved: boolean): void => { switched = saved; });
    await Promise.resolve();
    expect(switched).toBe(false);
    complete?.(ok('saved'));
    await switching;
  });
  expect(switched).toBe(true);
  expect(written).toEqual(['original edit', 'latest edit']);
});
