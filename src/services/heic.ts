import { mapWithConcurrency } from '../shared/asyncPool';
import type { FileDialogFilter, OpenFilePayload } from '../shared/ipc';
import { ok, type Result } from '../shared/result';
import { getFilemanApi } from './ipcClient';

const HEIC_DECODE_CONCURRENCY: number = 4;

export function isHeic(name: string): boolean { return /\.hei[cf]$/i.test(name); }

export async function pickImages(
  filters: readonly FileDialogFilter[],
  multiple: boolean,
  onDecodeProgress?: (completed: number, total: number) => void,
): Promise<Result<readonly OpenFilePayload[]>> {
  const api = getFilemanApi();
  const selected = await api.openExternalFileDialog(filters.map((filter: FileDialogFilter): FileDialogFilter =>
    filter.extensions.includes('jpg') ? { ...filter, extensions: [...filter.extensions, 'heic', 'heif'] } : filter), multiple);
  if (!selected.ok) return selected;
  return mapWithConcurrency(
    selected.value,
    HEIC_DECODE_CONCURRENCY,
    async (file: OpenFilePayload): Promise<Result<OpenFilePayload>> => {
      if (!isHeic(file.name)) return ok(file);
      const decoded = await api.decodeHeic(file.bytes);
      if (!decoded.ok) return decoded;
      return ok({ ...file, bytes: decoded.value, name: file.name.replace(/\.hei[cf]$/i, '.png') });
    },
    onDecodeProgress,
  );
}
