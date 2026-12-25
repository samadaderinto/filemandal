import { describe, expect, it } from 'vitest';
import { clampReadingIndex, migrateReaderStorage, readerStorageKey, validReadingBookmarks } from '../src/modules/reader/readerStorage';

describe('Reader storage', (): void => {
  it('keeps existing bookmarks, notes and position with only one path when names match', (): void => {
    const storage: Storage = window.localStorage;
    storage.clear();
    storage.setItem('filemandal:reader:pos:book.pdf', '16');
    storage.setItem('filemandal:reader:bm:book.pdf', '[16]');
    storage.setItem('filemandal:reader:notes:book.pdf', 'Review this');
    migrateReaderStorage(storage, 'book.pdf', '/first/book.pdf');
    migrateReaderStorage(storage, 'book.pdf', '/second/book.pdf');
    expect(storage.getItem(readerStorageKey('pos', '/first/book.pdf'))).toBe('16');
    expect(storage.getItem(readerStorageKey('bm', '/first/book.pdf'))).toBe('[16]');
    expect(storage.getItem(readerStorageKey('notes', '/first/book.pdf'))).toBe('Review this');
    expect(storage.getItem(readerStorageKey('pos', '/second/book.pdf'))).toBeNull();
    storage.clear();
  });
});

it('bounds invalid and out-of-range reading positions', (): void => {
  expect([-1, 2.8, 99, NaN, Infinity].map((index: number): number => clampReadingIndex(index, 5))).toEqual([0, 2, 4, 0, 0]);
});

it('drops invalid and duplicate bookmarks after a book changes length', (): void => {
  expect(validReadingBookmarks([2, -1, 2, 1.5, 9, 0, '1'], 3)).toEqual([2, 0]);
});
