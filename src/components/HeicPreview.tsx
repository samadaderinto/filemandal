import React, { useEffect, useState } from 'react';
import type { OpenFilePayload } from '../shared/ipc';
import { getFilemanApi } from '../services/ipcClient';

type Preview = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; url: string; bytes: Uint8Array };
export function HeicPreview({ file }: { file: OpenFilePayload }): React.JSX.Element {
  const [preview, setPreview] = useState<Preview>({ kind: 'loading' });
  useEffect(() => {
    let active: boolean = true;
    let url: string | undefined;
    setPreview({ kind: 'loading' });
    void getFilemanApi().decodeHeic(file.bytes).then((result): void => {
      if (!active) return;
      if (!result.ok) { setPreview({ kind: 'error', message: result.error.message }); return; }
      url = URL.createObjectURL(new Blob([result.value.slice()], { type: 'image/png' }));
      setPreview({ kind: 'ready', url, bytes: result.value });
    }).catch((error: unknown): void => { if (active) setPreview({ kind: 'error', message: String(error) }); });
    return (): void => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [file]);
  if (preview.kind !== 'ready') return <p role="status">{preview.kind === 'loading' ? 'Opening photo…' : preview.message}</p>;
  return <section className="flex h-full min-h-0 flex-col gap-2 p-3 dark:text-white">
    <h2>{file.name}</h2><a className="self-start underline" href={preview.url} download={file.name.replace(/\.hei[cf]$/i, '.png')}>Save PNG copy</a>
    <img className="min-h-0 max-w-full flex-1 object-contain" src={preview.url} alt={file.name} />
  </section>;
}
