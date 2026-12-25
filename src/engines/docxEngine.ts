import {
  AlignmentType,
  Document,
  HeadingLevel,
  Packer,
  PageBreak,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import { splitHtmlAtPageBreaks } from './documentPagination';
import JSZip from 'jszip';
import mammoth from 'mammoth';
import { createAppError, err, ok, type Result, toAppError } from '../shared/result';

export interface ParsedDocxResult {
  readonly html: string;
  readonly plainText: string;
  readonly warnings: ReadonlyArray<string>;
}

function htmlToPlainBlocks(html: string): ReadonlyArray<{ readonly isHeading: boolean; readonly text: string }> {
  const blocks: Array<{ readonly isHeading: boolean; readonly text: string }> = [];
  const normalized: string = html
    .replace(/<h1[^>]*>(.*?)<\/h1>/gi, '\n#HEADING#$1\n')
    .replace(/<h2[^>]*>(.*?)<\/h2>/gi, '\n#HEADING#$1\n')
    .replace(/<\/(p|li|div|tr)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');

  for (const rawLine of normalized.split('\n')) {
    const trimmed: string = rawLine.trim();
    if (trimmed.length === 0) continue;
    if (trimmed.startsWith('#HEADING#')) {
      blocks.push({ isHeading: true, text: trimmed.slice('#HEADING#'.length).trim() });
    } else {
      blocks.push({ isHeading: false, text: trimmed });
    }
  }
  return blocks;
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary: string = atob(base64);
  const bytes: Uint8Array = new Uint8Array(binary.length);
  for (let i: number = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary: string = '';
  const chunk: number = 0x8000;
  for (let i: number = 0; i < bytes.length; i += chunk) {
    const slice: Uint8Array = bytes.subarray(i, i + chunk);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

interface InlineStyleFlags {
  readonly bold: boolean;
  readonly italics: boolean;
  readonly underline: boolean;
  readonly strike: boolean;
  readonly color?: string;
}

function collectTextRuns(node: Node, inherited: InlineStyleFlags): TextRun[] {
  if (node.nodeType === 3) {
    const text: string = node.textContent ?? '';
    if (text.length === 0) return [];
    return [
      new TextRun({
        text,
        bold: inherited.bold,
        italics: inherited.italics,
        strike: inherited.strike,
        ...(inherited.underline ? { underline: {} } : {}),
        ...(inherited.color ? { color: inherited.color } : {}),
      }),
    ];
  }
  if (node.nodeType !== 1) return [];
  const el = node as HTMLElement;
  const tag: string = el.tagName.toLowerCase();
  if (tag === 'br') return [new TextRun({ break: 1 })];

  const cssColor: string = el.style?.color ?? '';
  const rgb: RegExpMatchArray | null = cssColor.match(/^rgb\(\s*(\d+),\s*(\d+),\s*(\d+)\s*\)$/i);
  const inlineColor: string | undefined = rgb
    ? rgb.slice(1).map((channel: string): string => Number(channel).toString(16).padStart(2, '0')).join('')
    : cssColor.replace(/^#/, '') || inherited.color;

  const nextFlags: InlineStyleFlags = {
    bold: inherited.bold || tag === 'strong' || tag === 'b',
    italics: inherited.italics || tag === 'em' || tag === 'i',
    underline: inherited.underline || tag === 'u',
    strike: inherited.strike || tag === 's' || tag === 'del',
    ...(inlineColor && /^[0-9A-Fa-f]{6}$/.test(inlineColor) ? { color: inlineColor } : {}),
  };

  const runs: TextRun[] = [];
  for (let i: number = 0; i < el.childNodes.length; i += 1) {
    const child = el.childNodes.item(i);
    if (child) runs.push(...collectTextRuns(child, nextFlags));
  }
  return runs;
}

function alignmentFromEl(el: HTMLElement): (typeof AlignmentType)[keyof typeof AlignmentType] | undefined {
  const align: string = (el.style?.textAlign || '').toLowerCase();
  if (align === 'center') return AlignmentType.CENTER;
  if (align === 'right') return AlignmentType.RIGHT;
  if (align === 'justify') return AlignmentType.JUSTIFIED;
  return undefined;
}

export async function buildDocxFromHtml(
  title: string,
  html: string,
): Promise<Result<Uint8Array>> {
  try {
    const children: Array<Paragraph | Table> = [
      new Paragraph({
        text: title || 'Untitled Document',
        heading: HeadingLevel.TITLE,
      }),
    ];

    if (typeof DOMParser !== 'undefined') {
      const parsed = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
      const baseFlags: InlineStyleFlags = {
        bold: false,
        italics: false,
        underline: false,
        strike: false,
      };

      const processBlock = (el: HTMLElement): void => {
        const tag: string = el.tagName.toLowerCase();
        const align = alignmentFromEl(el);

        if (tag === 'h1' || tag === 'h2' || tag === 'h3') {
          const heading =
            tag === 'h1'
              ? HeadingLevel.HEADING_1
              : tag === 'h2'
                ? HeadingLevel.HEADING_2
                : HeadingLevel.HEADING_3;
          children.push(
            new Paragraph({
              heading,
              ...(align ? { alignment: align } : {}),
              children: collectTextRuns(el, baseFlags),
            }),
          );
        } else if (tag === 'ul' || tag === 'ol') {
          const appendList = (list: Element, depth: number): void => {
            const level: number = Math.min(depth, 8);
            for (const item of Array.from(list.children)) {
              if (item.localName !== 'li') continue;
              const runs: TextRun[] = [];
              const nested: Element[] = [];
              for (const child of Array.from(item.childNodes)) {
                if (child instanceof Element && (child.localName === 'ol' || child.localName === 'ul')) nested.push(child);
                else runs.push(...collectTextRuns(child, baseFlags));
              }
              children.push(new Paragraph({
                ...(list.localName === 'ul' ? { bullet: { level } } : { numbering: { reference: 'default-numbering', level } }),
                children: runs,
              }));
              for (const child of nested) appendList(child, depth + 1);
            }
          };
          appendList(el, 0);
        } else if (tag === 'table') {
          const rows: TableRow[] = [];
          const trList = el.querySelectorAll('tr');
          trList.forEach((tr) => {
            const cells: TableCell[] = [];
            tr.querySelectorAll('th, td').forEach((cellEl) => {
              cells.push(
                new TableCell({
                  children: [
                    new Paragraph({
                      children: collectTextRuns(cellEl, baseFlags),
                    }),
                  ],
                }),
              );
            });
            if (cells.length > 0) rows.push(new TableRow({ children: cells }));
          });
          if (rows.length > 0) {
            children.push(
              new Table({
                width: { size: 100, type: WidthType.PERCENTAGE },
                rows,
              }),
            );
          }
        } else if (tag === 'hr' && el.dataset['pageBreak'] === 'true') {
          children.push(new Paragraph({ children: [new PageBreak()] }));
        } else {
          const runs = collectTextRuns(el, baseFlags);
          if (runs.length > 0) {
            children.push(
              new Paragraph({
                ...(align ? { alignment: align } : {}),
                children: runs,
              }),
            );
          }
        }
      };

      for (let i: number = 0; i < parsed.body.children.length; i += 1) {
        const node = parsed.body.children.item(i) as HTMLElement | null;
        if (node) processBlock(node);
      }
    } else {
      for (const [index, section] of splitHtmlAtPageBreaks(html).entries()) {
        if (index > 0) children.push(new Paragraph({ children: [new PageBreak()] }));
        for (const block of htmlToPlainBlocks(section)) {
          children.push(
            block.isHeading
              ? new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(block.text)] })
              : new Paragraph({ children: [new TextRun(block.text)] }),
          );
        }
      }
    }

    const doc: Document = new Document({
      numbering: {
        config: [
          {
            reference: 'default-numbering',
            levels: Array.from({ length: 9 }, (_, level: number) => ({
              level, format: 'decimal' as const, text: '%' + (level + 1) + '.', alignment: AlignmentType.LEFT,
              style: { paragraph: { indent: { left: (level + 1) * 720, hanging: 360 } } },
            })),
          },
        ],
      },
      sections: [{ children }],
    });
    const base64: string = await Packer.toBase64String(doc);
    return ok(base64ToUint8Array(base64));
  } catch (error: unknown) {
    return err(toAppError(error, 'CONVERSION_FAILED', 'Failed to build DOCX file.'));
  }
}

export async function buildDocxFromText(
  title: string,
  paragraphs: ReadonlyArray<string>,
): Promise<Result<Uint8Array>> {
  try {
    const children: Paragraph[] = [
      new Paragraph({
        text: title || 'Converted Document',
        heading: HeadingLevel.TITLE,
      }),
      ...paragraphs.map(
        (text: string) =>
          new Paragraph({
            children: [new TextRun(text)],
          }),
      ),
    ];

    const doc: Document = new Document({
      sections: [{ children }],
    });
    const base64: string = await Packer.toBase64String(doc);
    return ok(base64ToUint8Array(base64));
  } catch (error: unknown) {
    return err(toAppError(error, 'CONVERSION_FAILED', 'Failed to generate DOCX from text.'));
  }
}

function getElementsByLocalName(parent: Element, localName: string): ReadonlyArray<Element> {
  const out: Element[] = [];
  for (let i: number = 0; i < parent.children.length; i += 1) {
    const child: Element | null = parent.children.item(i);
    if (child && child.localName === localName) {
      out.push(child);
    }
  }
  return out;
}

function findFirstDescendant(parent: Element, localName: string): Element | null {
  const list = parent.getElementsByTagNameNS('*', localName);
  return list.item(0);
}

function renderRunXml(
  runEl: Element,
  mediaMap: ReadonlyMap<string, string>,
): { readonly html: string; readonly text: string } {
  const blip = findFirstDescendant(runEl, 'blip');
  if (blip) {
    const embedId: string | null =
      blip.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'embed') ??
      blip.getAttribute('r:embed');
    if (embedId) {
      const dataUrl: string | undefined = mediaMap.get(embedId);
      if (dataUrl) {
        return {
          html: `<img src="${dataUrl}" alt="Embedded image" style="width: 100%" />`,
          text: '',
        };
      }
    }
  }

  let textContent: string = '';

  for (let i: number = 0; i < runEl.children.length; i += 1) {
    const child: Element | null = runEl.children.item(i);
    if (!child) continue;
    if (child.localName === 't') {
      textContent += child.textContent ?? '';
    } else if (child.localName === 'tab') {
      textContent += ' ';
    } else if (child.localName === 'noBreakHyphen') {
      textContent += '\u2011';
    } else if (child.localName === 'br') {
      textContent += '\n';
    }
  }
  if (textContent.length === 0) {
    return { html: '', text: '' };
  }

  let html: string = escapeHtmlText(textContent).replace(/\n/g, '<br />');
  const rPr = findFirstDescendant(runEl, 'rPr');
  if (rPr) {
    const isEnabled = (el: Element | null): boolean => {
      if (!el) return false;
      const val: string = (el.getAttribute('w:val') ?? el.getAttribute('val') ?? '').toLowerCase();
      return val !== '0' && val !== 'false' && val !== 'none';
    };
    const bold = isEnabled(findFirstDescendant(rPr, 'b'));
    const italic = isEnabled(findFirstDescendant(rPr, 'i'));
    const underline = isEnabled(findFirstDescendant(rPr, 'u'));
    const strike = isEnabled(findFirstDescendant(rPr, 'strike'));
    const colorEl = findFirstDescendant(rPr, 'color');
    const highlightEl = isEnabled(findFirstDescendant(rPr, 'highlight'));
    const szEl = findFirstDescendant(rPr, 'sz');

    const styles: string[] = [];
    const colorVal: string | null = colorEl?.getAttribute('w:val') ?? colorEl?.getAttribute('val') ?? null;
    if (colorVal && colorVal !== 'auto' && /^[0-9A-Fa-f]{6}$/.test(colorVal)) {
      styles.push(`color:#${colorVal}`);
    }
    const szVal: string | null = szEl?.getAttribute('w:val') ?? szEl?.getAttribute('val') ?? null;
    if (szVal && !Number.isNaN(Number(szVal))) {
      const px: number = Math.round((Number(szVal) / 2) * 1.33);
      styles.push(`font-size:${px}px`);
    }

    if (styles.length > 0) {
      html = `<span style="${styles.join(';')}">${html}</span>`;
    }
    if (highlightEl) html = `<mark>${html}</mark>`;
    if (bold) html = `<strong>${html}</strong>`;
    if (italic) html = `<em>${html}</em>`;
    if (underline) html = `<u>${html}</u>`;
    if (strike) html = `<s>${html}</s>`;
  }

  return { html, text: textContent };
}

type DocxListType = 'ol' | 'ul';

interface RenderedParagraph {
  readonly html: string;
  readonly innerHtml: string;
  readonly text: string;
  readonly listType: DocxListType | null;
  readonly listLevel: number;
}

async function parseNumberingMap(zip: JSZip): Promise<ReadonlyMap<string, DocxListType>> {
  const result = new Map<string, DocxListType>();
  const numFile = zip.file('word/numbering.xml');
  if (!numFile) return result;

  const xmlText: string = await numFile.async('text');
  const xmlDoc = new DOMParser().parseFromString(xmlText, 'application/xml');

  const abstractFormats = new Map<string, DocxListType>();
  const abstractNodes = xmlDoc.getElementsByTagNameNS('*', 'abstractNum');
  for (let i: number = 0; i < abstractNodes.length; i += 1) {
    const absEl = abstractNodes.item(i);
    if (!absEl) continue;
    const absId: string | null = absEl.getAttribute('w:abstractNumId') ?? absEl.getAttribute('abstractNumId');
    if (!absId) continue;

    const lvlNodes = absEl.getElementsByTagNameNS('*', 'lvl');
    for (let j: number = 0; j < lvlNodes.length; j += 1) {
      const lvlEl = lvlNodes.item(j);
      if (!lvlEl) continue;
      const ilvl: string = lvlEl.getAttribute('w:ilvl') ?? lvlEl.getAttribute('ilvl') ?? '0';
      const fmtEl = findFirstDescendant(lvlEl, 'numFmt');
      const fmtVal: string = (fmtEl?.getAttribute('w:val') ?? fmtEl?.getAttribute('val') ?? '').toLowerCase();
      const listType: DocxListType = fmtVal === 'bullet' ? 'ul' : 'ol';
      abstractFormats.set(`${absId}:${ilvl}`, listType);
    }
  }

  const numNodes = xmlDoc.getElementsByTagNameNS('*', 'num');
  for (let i: number = 0; i < numNodes.length; i += 1) {
    const numEl = numNodes.item(i);
    if (!numEl) continue;
    const numId: string | null = numEl.getAttribute('w:numId') ?? numEl.getAttribute('numId');
    if (!numId) continue;
    const absRefEl = findFirstDescendant(numEl, 'abstractNumId');
    const absId: string | null = absRefEl?.getAttribute('w:val') ?? absRefEl?.getAttribute('val') ?? null;
    if (!absId) continue;

    for (const [key, listType] of abstractFormats.entries()) {
      if (key.startsWith(`${absId}:`)) {
        const ilvl: string = key.slice(absId.length + 1);
        result.set(`${numId}:${ilvl}`, listType);
      }
    }
  }

  return result;
}

function renderParagraphXml(
  pEl: Element,
  mediaMap: ReadonlyMap<string, string>,
  numberingMap: ReadonlyMap<string, DocxListType>,
): RenderedParagraph {
  const pPr = findFirstDescendant(pEl, 'pPr');
  const pStyle = pPr ? findFirstDescendant(pPr, 'pStyle') : null;
  const styleVal: string = (
    pStyle?.getAttribute('w:val') ??
    pStyle?.getAttribute('val') ??
    ''
  ).toLowerCase();

  let listType: DocxListType | null = null;
  let listLevel = 0;
  const numPr = pPr ? findFirstDescendant(pPr, 'numPr') : null;
  if (numPr) {
    const numIdEl = findFirstDescendant(numPr, 'numId');
    const ilvlEl = findFirstDescendant(numPr, 'ilvl');
    const numId: string = numIdEl?.getAttribute('w:val') ?? numIdEl?.getAttribute('val') ?? '';
    const ilvlStr: string = ilvlEl?.getAttribute('w:val') ?? ilvlEl?.getAttribute('val') ?? '0';
    const parsedLevel = Number.parseInt(ilvlStr, 10);
    listLevel = Number.isFinite(parsedLevel) && parsedLevel >= 0 ? parsedLevel : 0;
    if (numId && numId !== '0') {
      listType = numberingMap.get(`${numId}:${ilvlStr}`) ?? numberingMap.get(`${numId}:0`) ?? 'ol';
    }
  } else if (styleVal.includes('listbullet') || styleVal === 'bullet') {
    listType = 'ul';
  } else if (styleVal.includes('listnumber') || styleVal === 'numbered') {
    listType = 'ol';
  }

  const jcEl = pPr ? findFirstDescendant(pPr, 'jc') : null;
  const jcVal: string = (jcEl?.getAttribute('w:val') ?? jcEl?.getAttribute('val') ?? '').toLowerCase();
  const alignAttr: string =
    jcVal === 'center'
      ? ' style="text-align:center"'
      : jcVal === 'right'
        ? ' style="text-align:right"'
        : jcVal === 'both' || jcVal === 'justify'
          ? ' style="text-align:justify"'
          : '';

  let innerHtml: string = '';
  let plain: string = '';

  for (let i: number = 0; i < pEl.children.length; i += 1) {
    const child: Element | null = pEl.children.item(i);
    if (!child) continue;
    if (child.localName === 'r') {
      const r = renderRunXml(child, mediaMap);
      innerHtml += r.html;
      plain += r.text;
    } else if (child.localName === 'hyperlink') {
      for (const rChild of getElementsByLocalName(child, 'r')) {
        const r = renderRunXml(rChild, mediaMap);
        innerHtml += r.html;
        plain += r.text;
      }
    }
  }

  if (innerHtml.trim().length === 0) {
    return { html: '<p></p>', innerHtml: '', text: '', listType: null, listLevel: 0 };
  }

  if (listType) {
    return { html: `<li>${innerHtml}</li>`, innerHtml, text: plain, listType, listLevel };
  }

  if (styleVal.includes('heading1') || styleVal === 'title') {
    return { html: `<h1${alignAttr}>${innerHtml}</h1>`, innerHtml, text: plain, listType: null, listLevel: 0 };
  }
  if (styleVal.includes('heading2') || styleVal === 'subtitle') {
    return { html: `<h2${alignAttr}>${innerHtml}</h2>`, innerHtml, text: plain, listType: null, listLevel: 0 };
  }
  if (styleVal.includes('heading3')) {
    return { html: `<h3${alignAttr}>${innerHtml}</h3>`, innerHtml, text: plain, listType: null, listLevel: 0 };
  }
  return { html: `<p${alignAttr}>${innerHtml}</p>`, innerHtml, text: plain, listType: null, listLevel: 0 };
}

function flushListRuns(items: ReadonlyArray<RenderedParagraph>): string {
  if (items.length === 0) return '';
  const root: Element = document.createElement('div');
  const stack: Element[] = [];
  for (const item of items) {
    const level: number = Math.min(item.listLevel, stack.length);
    const type: DocxListType = item.listType ?? 'ol';
    stack.length = Math.min(stack.length, level + 1);
    let list: Element | undefined = stack[level];
    if (list?.localName !== type) {
      list = document.createElement(type);
      const parent: Element = stack[level - 1]?.lastElementChild ?? root;
      parent.appendChild(list);
      stack[level] = list;
    }
    const li: Element = document.createElement('li');
    li.innerHTML = item.innerHtml;
    list.appendChild(li);
  }
  return root.innerHTML;
}

async function parseDocxWithXml(bytes: Uint8Array): Promise<ParsedDocxResult | null> {
  if (typeof DOMParser === 'undefined') return null;
  const zip: JSZip = await JSZip.loadAsync(bytes);
  const docFile = zip.file('word/document.xml');
  if (!docFile) return null;

  const mediaMap = new Map<string, string>();
  const relsFile = zip.file('word/_rels/document.xml.rels');
  if (relsFile) {
    const relsXml: string = await relsFile.async('text');
    const relDoc = new DOMParser().parseFromString(relsXml, 'application/xml');
    const rels = relDoc.getElementsByTagName('Relationship');
    for (let i: number = 0; i < rels.length; i += 1) {
      const rel = rels.item(i);
      const id: string | null = rel?.getAttribute('Id') ?? null;
      const target: string | null = rel?.getAttribute('Target') ?? null;
      if (id && target && target.startsWith('media/')) {
        const mediaEntry = zip.file(`word/${target}`);
        if (mediaEntry) {
          const mediaBytes: Uint8Array = await mediaEntry.async('uint8array');
          const ext: string = target.split('.').pop()?.toLowerCase() ?? 'png';
          const mime: string = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : 'image/png';
          mediaMap.set(id, `data:${mime};base64,${uint8ArrayToBase64(mediaBytes)}`);
        }
      }
    }
  }

  const numberingMap = await parseNumberingMap(zip);
  const docXml: string = await docFile.async('text');
  const xmlDoc = new DOMParser().parseFromString(docXml, 'application/xml');
  const body = xmlDoc.getElementsByTagNameNS('*', 'body').item(0);
  if (!body) return null;

  const htmlParts: string[] = [];
  const textParts: string[] = [];
  let pendingList: RenderedParagraph[] = [];

  const flushPending = (): void => {
    if (pendingList.length > 0) {
      htmlParts.push(flushListRuns(pendingList));
      pendingList = [];
    }
  };

  for (let i: number = 0; i < body.children.length; i += 1) {
    const node: Element | null = body.children.item(i);
    if (!node) continue;

    if (node.localName === 'p') {
      const p = renderParagraphXml(node, mediaMap, numberingMap);
      if (p.listType) {
        pendingList.push(p);
      } else {
        flushPending();
        htmlParts.push(p.html);
      }
      if (p.text.trim().length > 0) textParts.push(p.text);
    } else if (node.localName === 'tbl') {
      flushPending();
      const rowsHtml: string[] = [];
      for (const tr of getElementsByLocalName(node, 'tr')) {
        const cellsHtml: string[] = [];
        for (const tc of getElementsByLocalName(tr, 'tc')) {
          const cellInner: string[] = [];
          let cellList: RenderedParagraph[] = [];
          for (const cp of getElementsByLocalName(tc, 'p')) {
            const p = renderParagraphXml(cp, mediaMap, numberingMap);
            if (p.listType) {
              cellList.push(p);
            } else {
              if (cellList.length > 0) {
                cellInner.push(flushListRuns(cellList));
                cellList = [];
              }
              cellInner.push(p.html);
            }
            if (p.text.trim().length > 0) textParts.push(p.text);
          }
          if (cellList.length > 0) {
            cellInner.push(flushListRuns(cellList));
          }
          cellsHtml.push(`<td>${cellInner.join('')}</td>`);
        }
        rowsHtml.push(`<tr>${cellsHtml.join('')}</tr>`);
      }
      htmlParts.push(`<table><tbody>${rowsHtml.join('')}</tbody></table>`);
    }
  }
  flushPending();

  return {
    html: normalizeImportedLists(htmlParts.join('')),
    plainText: textParts.join('\n'),
    warnings: [],
  };
}

const DOCX_STYLE_MAP: string[] = [
  "p[style-name='List Number'] => ol > li:fresh",
  "p[style-name='List Number 2'] => ol > li > ol > li:fresh",
  "p[style-name='List Number 3'] => ol > li > ol > li > ol > li:fresh",
  "p[style-name='List Bullet'] => ul > li:fresh",
  "p[style-name='List Bullet 2'] => ul > li > ul > li:fresh",
  "p[style-name='List Bullet 3'] => ul > li > ul > li > ul > li:fresh",
];

function normalizeImportedLists(html: string): string {
  if (typeof DOMParser === 'undefined' || !html.includes('<p')) {
    return html;
  }
  const parser: DOMParser = new DOMParser();
  const doc: globalThis.Document = parser.parseFromString(`<div>${html}</div>`, 'text/html');
  const root: Element | null = doc.body.firstElementChild;
  if (!root) return html;

  const children: Element[] = Array.from(root.children);
  let i = 0;
  while (i < children.length) {
    const first: Element | undefined = children[i];
    if (!first || first.tagName.toLowerCase() !== 'p') {
      i += 1;
      continue;
    }
    const firstText: string = (first.textContent ?? '').trim();
    const firstMatch: RegExpMatchArray | null = firstText.match(/^1([.)]?)\s+/);
    if (!firstMatch) {
      i += 1;
      continue;
    }

    const run: Element[] = [first];
    let expectedNum = 2;
    let j = i + 1;
    while (j < children.length) {
      const next: Element | undefined = children[j];
      if (!next || next.tagName.toLowerCase() !== 'p') break;
      const nextText: string = (next.textContent ?? '').trim();
      const nextMatch: RegExpMatchArray | null = nextText.match(/^(\d+)([.)]?)\s+/);
      if (!nextMatch || nextMatch[2] !== firstMatch[1] || Number(nextMatch[1]) !== expectedNum) break;
      run.push(next);
      expectedNum += 1;
      j += 1;
    }

    if (run.length >= 2) {
      const ol: HTMLOListElement = doc.createElement('ol');
      for (const pEl of run) {
        const li: HTMLLIElement = doc.createElement('li');
        // Word can split a marker, its tab, and the item body across styled runs.
        let remaining: number = (pEl.textContent ?? '').match(/^\s*\d+[.)]?\s+/)?.[0].length ?? 0;
        const walker: TreeWalker = doc.createTreeWalker(pEl, NodeFilter.SHOW_TEXT);
        while (remaining > 0) {
          const node: Node | null = walker.nextNode();
          if (!node) break;
          const value: string = node.textContent ?? '';
          node.textContent = value.slice(remaining);
          remaining -= Math.min(remaining, value.length);
        }
        li.append(...Array.from(pEl.childNodes));
        ol.appendChild(li);
      }
      root.insertBefore(ol, first);
      for (const pEl of run) {
        root.removeChild(pEl);
      }
      i = j;
    } else {
      i += 1;
    }
  }

  return root.innerHTML;
}

export async function parseDocxToHtml(bytes: Uint8Array): Promise<Result<ParsedDocxResult>> {
  if (bytes.byteLength === 0) {
    return err(createAppError('INVALID_INPUT', 'DOCX file is empty.'));
  }
  try {
    const xmlParsed = await parseDocxWithXml(bytes);
    if (xmlParsed && xmlParsed.html.trim().length > 0) {
      return ok(xmlParsed);
    }

    const arrayBuffer: ArrayBuffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer;

    const input: { arrayBuffer: ArrayBuffer } | { buffer: Buffer } =
      typeof Buffer !== 'undefined'
        ? { buffer: Buffer.from(bytes) }
        : { arrayBuffer };

    const htmlResult = await mammoth.convertToHtml(input, { styleMap: DOCX_STYLE_MAP });
    const textResult = await mammoth.extractRawText(input);
    return ok({
      html: normalizeImportedLists(htmlResult.value),
      plainText: textResult.value,
      warnings: htmlResult.messages.map((m) => m.message),
    });
  } catch (error: unknown) {
    return err(toAppError(error, 'PARSE_FAILED', 'Failed to parse DOCX file.'));
  }
}
