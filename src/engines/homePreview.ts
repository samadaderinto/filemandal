import { renderDiagramToSvg } from './diagramEngine';
import { colIndexToLabel, parseCellRef } from './sheetsEngine';
import { getContentBounds, whiteboardToSvg } from './whiteboardEngine';
import { type DiagramKind, type DocumentKind, type WhiteboardDocument, type WhiteboardElement } from '../shared/models';
import { err, ok, toAppError, type Result } from '../shared/result';

export interface PreviewColumn {
  readonly title: string;
  readonly items: readonly string[];
}

interface PreviewSlideItem {
  readonly kind: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly text: string;
  readonly fill: string;
  readonly color: string;
  readonly fontSize: number;
  readonly rotation: number;
  readonly image: string | null;
}

export type ThumbnailContent =
  | { readonly kind: 'text'; readonly lines: readonly string[]; readonly image?: string }
  | { readonly kind: 'sheet'; readonly headers: readonly string[]; readonly rows: readonly (readonly string[])[] }
  | { readonly kind: 'slide'; readonly background: string; readonly elements: readonly PreviewSlideItem[] }
  | { readonly kind: 'board'; readonly columns: readonly PreviewColumn[] }
  | { readonly kind: 'calendar'; readonly events: readonly { readonly date: string; readonly time: string; readonly title: string; readonly color: string }[] }
  | { readonly kind: 'diagram'; readonly diagramKind: DiagramKind; readonly code: string }
  | { readonly kind: 'svg'; readonly markup: string }
  | { readonly kind: 'empty' };

export interface FilePreviewInfo {
  readonly title: string;
  readonly content: ThumbnailContent;
}

type Data = Readonly<Record<string, unknown>>;

function record(value: unknown): Data | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Data : null;
}

function list(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

function records(value: unknown, limit: number): Data[] {
  return list(value).slice(0, limit).map(record).filter((item: Data | null): item is Data => item !== null);
}

function text(value: unknown, fallback: string = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function number(value: unknown, fallback: number = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function color(value: unknown, fallback: string): string {
  return typeof value === 'string' && /^(?:#[a-f0-9]{3,8}|transparent|white|black)$/i.test(value) ? value : fallback;
}

export function thumbnailText(html: string): string[] {
  return html.slice(0, 30_000)
    .replace(/<(?:br\b[^>]*|\/(?:p|div|li|h[1-6]|tr|blockquote))\s*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .split(/\r?\n/)
    .map((line: string): string => line.trim().slice(0, 180))
    .filter(Boolean)
    .slice(0, 8);
}

function sheetPreview(data: Data): ThumbnailContent {
  const tabs: readonly unknown[] = list(data['tabs']);
  const selected: Data | null = record(tabs.find((tab: unknown): boolean => record(tab)?.['id'] === data['activeTabId']) ?? tabs[0]);
  const cells: Data = record(selected?.['cells'] ?? data['cells']) ?? {};
  let firstRow: number = Infinity;
  let firstColumn: number = Infinity;
  for (const key of Object.keys(cells)) {
    if (!text(record(cells[key])?.['raw']).trim()) continue;
    const ref: ReturnType<typeof parseCellRef> = parseCellRef(key);
    if (!ref) continue;
    firstRow = Math.min(ref.row, firstRow);
    firstColumn = Math.min(ref.col, firstColumn);
  }
  if (!Number.isFinite(firstRow)) return { kind: 'empty' };
  const headers: string[] = Array.from({ length: 4 }, (_: unknown, column: number): string => colIndexToLabel(firstColumn + column));
  const rows: string[][] = Array.from({ length: 4 }, (_: unknown, row: number): string[] =>
    headers.map((column: string): string => text(record(cells[`${column}${firstRow + row + 1}`])?.['raw']).slice(0, 35)),
  );
  return { kind: 'sheet', headers, rows };
}

function slidePreview(data: Data): ThumbnailContent {
  const slide: Data | null = record(list(data['slides'])[0]);
  if (!slide) return { kind: 'empty' };
  const elements: PreviewSlideItem[] = records(slide['elements'], 100).map((item: Data): PreviewSlideItem => {
    const content: string = text(item['content']);
    return {
      kind: text(item['kind']), x: number(item['x']), y: number(item['y']),
      width: number(item['width']), height: number(item['height']),
      text: content.startsWith('data:') ? '' : content.slice(0, 240), fill: color(item['fillColor'], 'transparent'),
      color: color(item['textColor'], '#0F172A'), fontSize: number(item['fontSize'], 28),
      rotation: number(item['rotation']),
      image: /^data:image\/(?:png|jpe?g|webp|gif);base64,/i.test(content) ? content : null,
    };
  });
  return { kind: 'slide', background: color(slide['backgroundColor'], '#FFFFFF'), elements };
}

function whiteboardPreview(data: Data): ThumbnailContent {
  const elements: WhiteboardElement[] = [];
  for (const item of records(data['elements'], 400)) {
    const kind: unknown = item['kind'];
    if (kind !== 'rectangle' && kind !== 'ellipse' && kind !== 'diamond' && kind !== 'line' &&
      kind !== 'arrow' && kind !== 'pen' && kind !== 'text' && kind !== 'frame' && kind !== 'image') continue;
    const image: string = text(item['imageDataUrl']);
    elements.push({
      id: text(item['id']), kind, x: number(item['x']), y: number(item['y']),
      width: number(item['width']), height: number(item['height']),
      ...(typeof item['endX'] === 'number' ? { endX: number(item['endX']) } : {}),
      ...(typeof item['endY'] === 'number' ? { endY: number(item['endY']) } : {}),
      points: records(item['points'], 4000).map((point: Data): { x: number; y: number } => ({ x: number(point['x']), y: number(point['y']) })),
      text: text(item['text']).slice(0, 600), fillColor: color(item['fillColor'], 'transparent'),
      strokeColor: color(item['strokeColor'], '#0F172A'), strokeWidth: number(item['strokeWidth'], 2),
      fontSize: number(item['fontSize'], 18), roughness: 0, opacity: number(item['opacity'], 1),
      ...(/^data:image\/(?:png|jpe?g|webp|gif);base64,/i.test(image) ? { imageDataUrl: image } : {}),
    });
  }
  const bounds: ReturnType<typeof getContentBounds> = getContentBounds(elements);
  if (!bounds) return { kind: 'empty' };
  const doc: WhiteboardDocument = {
    id: text(data['id']), title: text(data['title']), backgroundColor: color(data['backgroundColor'], '#FFFFFF'),
    gridEnabled: false, elements, updatedAt: number(data['updatedAt']),
  };
  const padding: number = Math.max(12, Math.max(bounds.width, bounds.height) * 0.06);
  const viewBox: string = `${bounds.x - padding} ${bounds.y - padding} ${bounds.width + padding * 2} ${bounds.height + padding * 2}`;
  const markup: string = whiteboardToSvg(doc).replace(/width="1400" height="900" viewBox="[^"]+"/,
    `viewBox="${viewBox}" style="background:${doc.backgroundColor}"`);
  return { kind: 'svg', markup };
}

export function isNativePreviewKind(kind: DocumentKind): boolean {
  return kind !== 'pdf' && kind !== 'docx' && kind !== 'epub' && kind !== 'image';
}

export function diagramThumbnail(content: Extract<ThumbnailContent, { kind: 'diagram' }>, dark: boolean): string {
  return renderDiagramToSvg(content.diagramKind, content.code, dark ? 'dark' : 'light');
}

export function parseHomePreview(kind: DocumentKind, rawText: string, fileName: string): Result<FilePreviewInfo> {
  try {
    const parsed: unknown = JSON.parse(rawText);
    const data: Data | null = record(parsed);
    if (!data) return ok({ title: fileName, content: { kind: 'empty' } });
    const title: string = text(data['title']).trim() || fileName;
    let content: ThumbnailContent = { kind: 'empty' };
    if (kind === 'doc') {
      const html: string = text(data['htmlContent']);
      const lines: string[] = thumbnailText(html);
      const image: string | undefined = html.match(/<img\b[^>]*\bsrc=["'](data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/=]+)["']/i)?.[1];
      if (lines.length || image) content = { kind: 'text', lines, ...(image ? { image } : {}) };
    } else if (kind === 'note') {
      const notes: Data[] = records(data['notes'], 200);
      const note: Data | undefined = notes.find((item: Data): boolean => item['id'] === data['activeNoteId']) ?? notes[0];
      const lines: string[] = [text(note?.['title']), ...text(note?.['content']).split(/\r?\n/).slice(0, 12)]
        .map((line: string): string => line.replace(/^\s*(?:#{1,6}\s+|[-*]\s+)/, '').trim().slice(0, 180)).filter(Boolean).slice(0, 8);
      if (lines.length) content = { kind: 'text', lines };
    } else if (kind === 'sheets') {
      content = sheetPreview(data);
    } else if (kind === 'slides') {
      content = slidePreview(data);
    } else if (kind === 'whiteboard') {
      content = whiteboardPreview(data);
    } else if (kind === 'kanban') {
      const columns: PreviewColumn[] = records(data['columns'], 4).map((column: Data): PreviewColumn => ({
        title: text(column['title']), items: records(column['cards'], 4).map((card: Data): string => text(card['title'])).filter(Boolean),
      }));
      if (columns.length) content = { kind: 'board', columns };
    } else if (kind === 'calendar') {
      const events: Extract<ThumbnailContent, { kind: 'calendar' }>['events'] = records(data['events'], 300)
        .map((item: Data) => ({ date: text(item['date']), time: text(item['startTime']), title: text(item['title']), color: color(item['color'], '#2563EB') }))
        .filter((event): boolean => /^\d{4}-\d{2}-\d{2}$/.test(event.date))
        .sort((a, b): number => `${a.date}T${a.time}`.localeCompare(`${b.date}T${b.time}`)).slice(0, 4);
      if (events.length) content = { kind: 'calendar', events };
    } else if (kind === 'diagram') {
      const diagramKind: unknown = data['kind'];
      const code: string = text(data['code']).trim().slice(0, 18_000);
      if (code && (diagramKind === 'flowchart' || diagramKind === 'sequence' || diagramKind === 'erd' ||
        diagramKind === 'mindmap' || diagramKind === 'gantt' || diagramKind === 'class' || diagramKind === 'state')) {
        content = { kind: 'diagram', diagramKind, code };
      }
    }
    return ok({ title, content });
  } catch (error: unknown) {
    return err(toAppError(error, 'PARSE_FAILED', 'Could not read the file preview.'));
  }
}
