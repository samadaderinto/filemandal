type ReaderStorageField = 'pos' | 'bm' | 'notes';

export function readerStorageKey(field: ReaderStorageField, path: string): string {
  return `filemandal:reader:${field}:path:${encodeURIComponent(path)}`;
}

export function migrateReaderStorage(storage: Pick<Storage, 'getItem' | 'setItem'>, name: string, path: string): void {
  const ownerKey: string = `filemandal:reader:legacy-owner:${name}`;
  if (storage.getItem(ownerKey) !== null) return;

  const fields: readonly ReaderStorageField[] = ['pos', 'bm', 'notes'];
  for (const field of fields) {
    const legacyValue: string | null = storage.getItem(`filemandal:reader:${field}:${name}`);
    const nextKey: string = readerStorageKey(field, path);
    if (legacyValue !== null && storage.getItem(nextKey) === null) storage.setItem(nextKey, legacyValue);
  }
  storage.setItem(ownerKey, path);
}

export function clampReadingIndex(index: number, count: number): number {
  return Number.isFinite(index) ? Math.max(0, Math.min(Math.floor(index), count - 1)) : 0;
}

export function validReadingBookmarks(bookmarks: readonly unknown[], count: number): readonly number[] {
  return [...new Set(bookmarks.filter((index: unknown): index is number =>
    typeof index === 'number' && Number.isInteger(index) && index >= 0 && index < count,
  ))];
}
