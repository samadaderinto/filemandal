import React, { useState } from 'react';
import { transformText, type TextOperation } from '../../engines/workspaceCommands';
import { getFilemanApi } from '../../services/ipcClient';
import { type Result } from '../../shared/result';

const FIELD: string = 'w-full rounded-lg border border-slate-200 bg-white p-2 text-sm dark:border-slate-700 dark:bg-slate-950';

export function TextTransform(): React.JSX.Element {
  const [source, setSource] = useState<string>('');
  const [operation, setOperation] = useState<TextOperation>('upper');
  const [notice, setNotice] = useState<string>('');
  const output: string = transformText(source, operation);

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(output);
      setNotice('Copied text.');
    } catch (error: unknown) {
      setNotice(error instanceof Error ? `Could not copy text. ${error.message}` : 'Could not copy text.');
    }
  };

  const save = async (): Promise<void> => {
    const result: Result<string> = await getFilemanApi().saveExternalFileDialog(
      'transformed.txt',
      [{ name: 'Plain text', extensions: ['txt'] }],
      new TextEncoder().encode(output),
    );
    setNotice(result.ok ? `Saved to ${result.value}` : result.error.message);
  };

  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100">
      <h2 className="font-semibold">Text Transform</h2>
      <select
        aria-label="Text operation"
        value={operation}
        className={FIELD}
        onChange={(event: React.ChangeEvent<HTMLSelectElement>): void => {
          const value: string = event.target.value;
          if (value === 'upper' || value === 'lower' || value === 'trim' || value === 'sort' || value === 'dedupe') {
            setOperation(value);
            setNotice('');
          }
        }}
      >
        <option value="upper">Uppercase</option>
        <option value="lower">Lowercase</option>
        <option value="trim">Trim whitespace</option>
        <option value="sort">Sort lines</option>
        <option value="dedupe">Remove duplicate lines</option>
      </select>
      <div className="grid gap-3 md:grid-cols-2">
        <label className="space-y-1 text-sm">
          <span>Source text</span>
          <textarea rows={6} className={FIELD} value={source} onChange={(event: React.ChangeEvent<HTMLTextAreaElement>): void => {
            setSource(event.target.value);
            setNotice('');
          }} />
        </label>
        <label className="space-y-1 text-sm">
          <span>Transformed text</span>
          <textarea rows={6} className={FIELD} value={output} readOnly />
        </label>
      </div>
      <div className="flex gap-2">
        <button type="button" disabled={!output} onClick={(): void => { void copy(); }} className="rounded-lg bg-blue-600 px-3 py-1.5 text-sm text-white disabled:opacity-50">Copy text</button>
        <button type="button" disabled={!output} onClick={(): void => { void save(); }} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm disabled:opacity-50 dark:border-slate-700">Save .txt</button>
      </div>
      {notice && <p role="status" className="text-sm">{notice}</p>}
    </section>
  );
}
