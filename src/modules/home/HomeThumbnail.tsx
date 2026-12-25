import React, { useEffect, useRef, useState } from 'react';
import { File } from 'lucide-react';
import { parseDocxToHtml } from '../../engines/docxEngine';
import { parseEpub } from '../../engines/epubEngine';
import { diagramThumbnail, isNativePreviewKind, thumbnailText, type FilePreviewInfo, type ThumbnailContent } from '../../engines/homePreview';
import { renderPdfPageToCanvas } from '../../engines/pdfRenderEngine';
import { getFilemanApi } from '../../services/ipcClient';
import { type WorkspaceFileEntry } from '../../shared/models';

interface HomeThumbnailProps {
  readonly entry: WorkspaceFileEntry;
  readonly preview: FilePreviewInfo | undefined;
  readonly compact?: boolean;
}

type BinaryPreview =
  | { readonly status: 'idle' | 'loading' | 'unavailable' }
  | { readonly status: 'image'; readonly url: string }
  | { readonly status: 'content'; readonly content: ThumbnailContent };

const IMAGE_TYPES: Readonly<Record<string, string>> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', svg: 'image/svg+xml',
};

function svgUrl(markup: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
}

async function loadBinaryPreview(entry: Pick<WorkspaceFileEntry, 'path' | 'name' | 'kind'>): Promise<BinaryPreview> {
  const read: Awaited<ReturnType<ReturnType<typeof getFilemanApi>['readWorkspaceBinaryFile']>> =
    await getFilemanApi().readWorkspaceBinaryFile(entry.path);
  if (!read.ok) return { status: 'unavailable' };
  const bytes: Uint8Array = read.value;
  if (entry.kind === 'image') {
    const ext: string = entry.name.split('.').at(-1)?.toLowerCase() ?? '';
    if (ext === 'txt' || ext === 'md') {
      return { status: 'content', content: { kind: 'text', lines: thumbnailText(new TextDecoder().decode(bytes)) } };
    }
    if (ext === 'heic' || ext === 'heif') {
      const decoded = await getFilemanApi().decodeHeic(bytes);
      return decoded.ok ? { status: 'image', url: URL.createObjectURL(new Blob([decoded.value.slice()], { type: 'image/png' })) } : { status: 'unavailable' };
    }
    const mimeType: string | undefined = IMAGE_TYPES[ext];
    if (!mimeType) return { status: 'unavailable' };
    return { status: 'image', url: URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mimeType })) };
  }
  if (entry.kind === 'pdf') {
    const canvas: HTMLCanvasElement = document.createElement('canvas');
    const rendered: Awaited<ReturnType<typeof renderPdfPageToCanvas>> = await renderPdfPageToCanvas(bytes, 1, canvas, 0.36);
    return rendered.ok ? { status: 'image', url: canvas.toDataURL('image/png') } : { status: 'unavailable' };
  }

  if (entry.kind === 'docx') {
    const doc: Awaited<ReturnType<typeof parseDocxToHtml>> = await parseDocxToHtml(bytes);
    if (doc.ok) return { status: 'content', content: { kind: 'text', lines: thumbnailText(doc.value.html) } };
  }
  if (entry.kind === 'epub') {
    const book: Awaited<ReturnType<typeof parseEpub>> = await parseEpub(bytes);
    if (book.ok) {
      return { status: 'content', content: { kind: 'text', lines: [book.value.title, ...thumbnailText(book.value.chapters[0]?.htmlContent ?? '')] } };
    }
  }
  return { status: 'unavailable' };
}

function ContentPreview({ content }: { readonly content: ThumbnailContent }): React.JSX.Element {
  switch (content.kind) {
    case 'text':
      return (
        <div className="mx-4 mt-3 h-full space-y-1.5 rounded-t bg-white px-3 py-2.5 text-left text-[9px] leading-tight text-slate-600 shadow-sm dark:bg-slate-800 dark:text-slate-300">
          {content.lines.map((line: string, index: number): React.JSX.Element => (
            <p key={index} className={index === 0 ? 'line-clamp-2 text-[11px] font-bold text-slate-900 dark:text-slate-100' : 'line-clamp-2'}>{line}</p>
          ))}
          {content.image && <img src={content.image} alt="" className="max-h-24 w-full object-contain object-left" />}
        </div>
      );
    case 'sheet':
      return (
        <table className="mx-auto mt-2 w-[calc(100%_-_1rem)] table-fixed border-collapse bg-white text-left text-[9px] text-slate-700 dark:bg-slate-900 dark:text-slate-200">
          <thead className="bg-teal-100 text-teal-900 dark:bg-teal-950 dark:text-teal-200">
            <tr>{content.headers.map((value: string): React.JSX.Element => <th key={value} className="border border-teal-200 px-1 py-1 text-center dark:border-teal-900">{value}</th>)}</tr>
          </thead>
          <tbody>{content.rows.map((row: readonly string[], index: number): React.JSX.Element => (
            <tr key={index}>{row.map((value: string, col: number): React.JSX.Element => (
              <td key={col} className="h-5 truncate border border-slate-200 px-1 dark:border-slate-700">{value}</td>
            ))}</tr>
          ))}</tbody>
        </table>
      );
    case 'slide':
      return (
        <div className="flex h-full items-center justify-center p-2">
          <div className="relative aspect-video max-h-full w-full max-w-64 overflow-hidden rounded border border-slate-200 shadow-sm dark:border-slate-700" style={{ backgroundColor: content.background }}>
            {content.elements.map((item, index: number): React.JSX.Element => (
              <div key={index} className="absolute overflow-hidden whitespace-pre-wrap leading-tight" style={{
                left: `${item.x / 9.6}%`, top: `${item.y / 5.4}%`, width: `${item.width / 9.6}%`, height: `${item.height / 5.4}%`,
                backgroundColor: item.fill, color: item.color, fontSize: `${Math.max(2, item.fontSize / 4.8)}px`,
                borderRadius: item.kind === 'shape' && item.width === item.height ? 2 : 0,
                transform: `rotate(${item.rotation}deg)`,
              }}>
                {item.image ? <img src={item.image} alt="" className="h-full w-full object-contain" /> : item.text}
              </div>
            ))}
          </div>
        </div>
      );
    case 'board':
      return (
        <div className="flex h-full gap-1 overflow-hidden p-2">
          {content.columns.map((column, index: number): React.JSX.Element => (
            <div key={index} className="min-w-0 flex-1 space-y-1 rounded bg-slate-200/70 p-1 dark:bg-slate-800">
              <p className="truncate px-0.5 text-[9px] font-semibold text-slate-700 dark:text-slate-100">{column.title}</p>
              {column.items.map((item: string, row: number): React.JSX.Element => (
                <p key={row} className="truncate rounded bg-white px-1 py-0.5 text-[8px] text-slate-600 dark:bg-slate-950 dark:text-slate-300">{item}</p>
              ))}
            </div>
          ))}
        </div>
      );
    case 'calendar':
      return (
        <div className="space-y-1 p-2">
          {content.events.map((event, index: number): React.JSX.Element => (
            <div key={index} className="flex items-center gap-1.5 rounded border-l-2 bg-white p-1 text-[9px] dark:bg-slate-800" style={{ borderLeftColor: event.color }}>
              <span className="w-9 shrink-0 rounded bg-orange-100 py-0.5 text-center font-bold text-orange-800 dark:bg-orange-950 dark:text-orange-200">{event.date.slice(5)}</span>
              <span className="truncate font-semibold text-slate-800 dark:text-slate-200">{event.title || 'Untitled event'}</span>
              <span className="ml-auto shrink-0 text-[8px] text-slate-500 dark:text-slate-400">{event.time}</span>
            </div>
          ))}
        </div>
      );
    case 'svg':
      return <img src={svgUrl(content.markup)} alt="" className="h-full w-full object-contain p-1" />;
    case 'diagram':
      return (
        <>
          <img src={svgUrl(diagramThumbnail(content, false))} alt="" className="h-full w-full object-contain p-1 dark:hidden" />
          <img src={svgUrl(diagramThumbnail(content, true))} alt="" className="hidden h-full w-full object-contain p-1 dark:block" />
        </>
      );
    case 'empty':
      return <div className="m-4 h-full rounded-t border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-800" />;
  }
}

export function HomeThumbnail({ entry, preview, compact = false }: HomeThumbnailProps): React.JSX.Element {
  const frame = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState<boolean>(false);
  const [binary, setBinary] = useState<BinaryPreview>({ status: 'idle' });
  const binaryKind: boolean = !isNativePreviewKind(entry.kind);

  useEffect((): (() => void) | undefined => {
    if (!binaryKind || visible || !frame.current) return undefined;
    if (typeof IntersectionObserver !== 'function') {
      setVisible(true);
      return undefined;
    }
    const observer: IntersectionObserver = new IntersectionObserver((entries: IntersectionObserverEntry[]): void => {
      if (entries.some((item: IntersectionObserverEntry): boolean => item.isIntersecting)) setVisible(true);
    }, { rootMargin: '200px' });
    observer.observe(frame.current);
    return (): void => observer.disconnect();
  }, [binaryKind, visible]);

  const { path, name, kind, updatedAt, sizeBytes } = entry;
  useEffect((): (() => void) | undefined => {
    if (!binaryKind || !visible) return undefined;
    let active: boolean = true;
    let objectUrl: string | null = null;
    setBinary({ status: 'loading' });
    void loadBinaryPreview({ path, name, kind }).then((result: BinaryPreview): void => {
      if (result.status === 'image' && result.url.startsWith('blob:')) objectUrl = result.url;
      if (active) setBinary(result);
      else if (objectUrl) URL.revokeObjectURL(objectUrl);
    }).catch((error: unknown): void => {
      console.warn('Could not render file thumbnail.', error);
      if (active) setBinary({ status: 'unavailable' });
    });
    return (): void => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [binaryKind, visible, path, name, kind, updatedAt, sizeBytes]);

  const content: ThumbnailContent | undefined = preview?.content ?? (binary.status === 'content' ? binary.content : undefined);
  return (
    <div
      ref={frame}
      data-preview-kind={content?.kind ?? (binary.status === 'image' ? 'image' : 'unavailable')}
      className={`overflow-hidden bg-slate-100 dark:bg-slate-950 ${compact ? 'h-10 w-14 shrink-0 rounded border border-slate-200 dark:border-slate-700' : 'h-36 w-full'}`}
      aria-hidden="true"
    >
      {binary.status === 'image' ? (
        <img src={binary.url} alt="" onError={(): void => setBinary({ status: 'unavailable' })} className="h-full w-full object-contain" />
      ) : content ? (
        <div className={compact ? 'h-[400%] w-[400%] origin-top-left scale-25' : 'h-full w-full'}>
          <ContentPreview content={content} />
        </div>
      ) : (
        <div className="flex h-full items-center justify-center text-slate-400 dark:text-slate-500">
          <File className={compact ? 'h-4 w-4' : 'h-7 w-7'} />
        </div>
      )}
    </div>
  );
}
