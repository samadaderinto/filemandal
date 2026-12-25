import React, { useRef, useState } from 'react';
import { extractTextFromPdf } from '../../engines/pdfRenderEngine';
import { getFilemanApi } from '../../services/ipcClient';
import type { OpenFilePayload } from '../../shared/ipc';

interface Book { file: File; pages: readonly string[] }
type Phase = 'idle' | 'indexing' | 'recognizing';
export function PdfLibrarySearch({ onOpen }: { onOpen: (file: OpenFilePayload) => void }): React.JSX.Element {
  const picker = useRef<HTMLInputElement>(null);
  const [books, setBooks] = useState<readonly Book[]>([]);
  const [query, setQuery] = useState<string>('');
  const [phase, setPhase] = useState<Phase>('idle');
  const [notice, setNotice] = useState<string>('');
  const busy: boolean = phase !== 'idle';
  async function index(files: readonly File[]): Promise<void> {
    setPhase('indexing');
    setBooks([]);
    const indexed: Book[] = [];
    const failed: string[] = [];
    try {
      for (const file of files.filter((item: File): boolean => /\.pdf$/i.test(item.name))) {
        const result = await extractTextFromPdf(new Uint8Array(await file.arrayBuffer()));
        if (result.ok) indexed.push({ file, pages: result.value });
        else failed.push(file.name);
      }
      setBooks(indexed);
      setNotice(indexed.length + ' PDFs indexed.' + (failed.length ? ' Could not read ' + failed.join(', ') : ''));
    } catch (error: unknown) { setNotice(String(error)); }
    finally { setPhase('idle'); }
  }
  async function recognize(book: Book): Promise<void> {
    setPhase('recognizing');
    try {
      const result = await getFilemanApi().recognizePdf(new Uint8Array(await book.file.arrayBuffer()));
      if (!result.ok) { setNotice(result.error.message); return; }
      const text = await extractTextFromPdf(result.value);
      if (!text.ok) { setNotice(text.error.message); return; }
      const saved = await getFilemanApi().saveExternalFileDialog(book.file.name.replace(/\.pdf$/i, '-searchable.pdf'), [{ name: 'PDF', extensions: ['pdf'] }], result.value);
      if (!saved.ok) { setNotice(saved.error.message); return; }
      const file = new File([new Uint8Array(result.value)], saved.value.split('/').pop() || book.file.name);
      setBooks((items: readonly Book[]): readonly Book[] => items.map((item: Book): Book => item === book ? { file, pages: text.value } : item));
      setNotice('Saved searchable copy.');
    } catch (error: unknown) { setNotice(String(error)); }
    finally { setPhase('idle'); }
  }
  const needle: string = query.trim().toLowerCase().replace(/\s+/g, ' ');
  const results = books.flatMap((book: Book) => book.pages.flatMap((page: string, index: number) => {
    const at: number = needle && page !== '[Page ' + (index + 1) + ']' ? page.toLowerCase().indexOf(needle) : -1;
    return at < 0 ? [] : [{ book, page: index + 1, snippet: page.slice(Math.max(0, at - 40), at + needle.length + 65) }];
  }));
  return <details className="mx-4 my-2 rounded border p-3 text-sm dark:border-slate-700 dark:text-slate-100">
    <summary className="cursor-pointer font-semibold">Search inside PDFs</summary>
    <input hidden type="file" multiple ref={(node: HTMLInputElement | null): void => { picker.current = node; node?.setAttribute('webkitdirectory', ''); }}
      onChange={(event: React.ChangeEvent<HTMLInputElement>): void => { const files = Array.from(event.target.files ?? []); event.target.value = ''; void index(files); }} />
    <button type="button" disabled={busy} onClick={(): void => picker.current?.click()}>Choose PDF folder</button>
    <input className="mx-2 rounded border px-2 dark:border-slate-600 dark:bg-slate-900" aria-label="Search PDF text" placeholder="Search for a phrase" value={query} onChange={(event: React.ChangeEvent<HTMLInputElement>): void => setQuery(event.target.value)} />
    <p role="status">{busy ? (phase === 'indexing' ? 'Indexing PDFs…' : 'Recognizing text…') : notice}</p>
    {books.filter((book: Book): boolean => book.pages.some((page: string, i: number): boolean => page === '[Page ' + (i + 1) + ']')).map((book: Book) => <button className="block" disabled={busy} key={book.file.webkitRelativePath || book.file.name} onClick={(): void => { void recognize(book); }}>Recognize text in {book.file.name}</button>)}
    {needle && books.length > 0 && results.length === 0 && <p>No matching pages.</p>}
    <div className="max-h-64 overflow-auto">{results.map(({book,page,snippet}) => <button className="block p-1 text-left" key={(book.file.webkitRelativePath || book.file.name) + ':' + page} onClick={async (): Promise<void> => {
      try { onOpen({ path: book.file.webkitRelativePath || book.file.name, name: book.file.name, readerPage: page, bytes: new Uint8Array(await book.file.arrayBuffer()) }); }
      catch (error: unknown) { setNotice(String(error)); }
    }}><strong>{book.file.webkitRelativePath || book.file.name} · Page {page}</strong> {snippet}</button>)}</div>
  </details>;
}
