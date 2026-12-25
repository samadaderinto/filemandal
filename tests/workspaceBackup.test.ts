import { describe, expect, it } from 'vitest';
import { getFilemanApi } from '../src/services/ipcClient';
import { type FilemanIpcApi } from '../src/shared/ipc';

describe('Workspace backup byte reads', (): void => {
  it('reads both native workspace text and raw binary bytes from browser storage', async (): Promise<void> => {
    localStorage.clear();
    const api: FilemanIpcApi = getFilemanApi();
    const bytes: Uint8Array = new Uint8Array(200_000);
    bytes[0] = 255;
    bytes[199_999] = 129;
    expect((await api.writeWorkspaceBinaryFile('image.bin', bytes)).ok).toBe(true);
    expect(await api.readWorkspaceBinaryFile('image.bin')).toEqual({ ok: true, value: bytes });
    expect((await api.writeWorkspaceTextFile('notes.md', 'São Paulo')).ok).toBe(true);
    expect(await api.readWorkspaceBinaryFile('notes.md')).toEqual({
      ok: true, value: new TextEncoder().encode('São Paulo'),
    });
    localStorage.clear();
  }, 15000);
});
