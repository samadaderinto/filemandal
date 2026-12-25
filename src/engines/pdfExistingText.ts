import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, StandardFonts, type PDFFont, type PDFObject } from 'pdf-lib';
import { createAppError, err, ok, toAppError, type Result } from '../shared/result';

type EncodeText = (text: string) => string | null;

interface TextOperand {
  readonly stream: number;
  readonly offset: number;
  readonly length: number;
  readonly encode: EncodeText;
}

function asByteString(bytes: Uint8Array): string {
  const chunks: string[] = [];
  for (let offset: number = 0; offset < bytes.length; offset += 8192) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 8192)));
  }
  return chunks.join('');
}

function operandHex(token: string): string {
  if (token.startsWith('<')) {
    const hex: string = token.slice(1, -1).replace(/\s/g, '').toUpperCase();
    return hex.length % 2 === 1 ? hex + '0' : hex;
  }
  const literal: string = token.slice(1, -1).replace(/\r\n?/g, '\n')
    .replace(/\\([0-7]{1,3}|[\s\S])/g, (_match: string, escaped: string): string => {
      const special: Readonly<Record<string, string>> = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '\n': '' };
      return /^[0-7]/.test(escaped) ? String.fromCharCode(parseInt(escaped, 8) & 255) : special[escaped] ?? escaped;
    });
  return Array.from(literal, (character: string): string => character.charCodeAt(0).toString(16).padStart(2, '0')).join('').toUpperCase();
}

function compositeEncoder(dict: PDFDict): EncodeText | undefined {
  if (dict.get(PDFName.of('Subtype'))?.toString() !== '/Type0' ||
    dict.get(PDFName.of('Encoding'))?.toString() !== '/Identity-H') return undefined;
  const cmap: PDFObject | undefined = dict.lookup(PDFName.of('ToUnicode'));
  if (!(cmap instanceof PDFRawStream)) return undefined;
  const source: string = asByteString(decodePDFRawStream(cmap).decode());
  const glyphs: Map<string, string> = new Map();
  const add = (code: string, unicode: number): void => {
    if (unicode > 0xffff || (unicode >= 0xd800 && unicode <= 0xdfff)) return;
    const character: string = String.fromCharCode(unicode);
    const previous: string | undefined = glyphs.get(character);
    glyphs.set(character, previous === undefined || previous === code ? code : '');
  };
  for (const block of source.matchAll(/beginbfchar\b([\s\S]*?)endbfchar/g)) {
    for (const pair of (block[1] ?? '').matchAll(/<([\da-f]{4})>\s*<([\da-f]{4})>/gi)) {
      if (pair[1] && pair[2]) add(pair[1].toUpperCase(), parseInt(pair[2], 16));
    }
  }
  for (const block of source.matchAll(/beginbfrange\b([\s\S]*?)endbfrange/g)) {
    for (const row of (block[1] ?? '').split(/\r?\n/)) {
      const range: RegExpMatchArray | null = row.match(/^\s*<([\da-f]{4})>\s*<([\da-f]{4})>\s*<([\da-f]{4})>\s*$/i);
      if (!range?.[1] || !range[2] || !range[3]) continue;
      const first: number = parseInt(range[1], 16);
      const last: number = parseInt(range[2], 16);
      const unicode: number = parseInt(range[3], 16);
      for (let code: number = first; code <= last; code += 1) {
        add(code.toString(16).toUpperCase().padStart(4, '0'), unicode + code - first);
      }
    }
  }
  return (text: string): string | null => {
    const codes: (string | undefined)[] = Array.from(text, (character: string): string | undefined => glyphs.get(character));
    return codes.every(Boolean) ? codes.join('') : null;
  };
}

export async function replaceExistingPdfText(
  bytes: Uint8Array, pageIndex: number, original: string, replacement: string,
): Promise<Result<Uint8Array>> {
  if (!original.trim() || !replacement.trim() || /[\r\n]/.test(replacement)) {
    return err(createAppError('INVALID_INPUT', 'Enter a nonempty, single-line replacement.'));
  }
  try {
    const doc: PDFDocument = await PDFDocument.load(bytes);
    const page: ReturnType<PDFDocument['getPages']>[number] | undefined = doc.getPages()[pageIndex];
    if (!page) return err(createAppError('INVALID_INPUT', 'The selected PDF page does not exist.'));
    const contents: ReturnType<typeof page.node.Contents> = page.node.Contents();
    const streams: readonly PDFObject[] = contents instanceof PDFArray ? contents.asArray() : contents ? [contents] : [];
    const fonts: PDFDict | undefined = page.node.Resources()?.lookupMaybe(PDFName.of('Font'), PDFDict);
    const fontCache: Map<string, EncodeText> = new Map();
    const sources: string[] = [];
    const matches: TextOperand[] = [];
    let encode: EncodeText | undefined;
    let inText: boolean = false;

    for (const [streamIndex, reference] of streams.entries()) {
      const stream: unknown = reference instanceof PDFRawStream ? reference : doc.context.lookup(reference);
      if (!(stream instanceof PDFRawStream)) return err(createAppError('UNSUPPORTED_FORMAT', 'This page uses an unsupported content stream.'));
      const source: string = asByteString(decodePDFRawStream(stream).decode());
      sources.push(source);
      // Reject unfamiliar tokens rather than risk changing data inside a string or inline image.
      const lexer: RegExp = /\s+|%[^\r\n]*|\((?:[^()\\]|\\[\s\S])*\)|<[\da-f\s]*>|<<|>>|[\[\]{}]|\/?[^\s()<>\[\]{}\/%]+/giy;
      const operands: Array<{ readonly text: string; readonly offset: number }> = [];
      let match: RegExpExecArray | null;
      let end: number = 0;
      while ((match = lexer.exec(source))) {
        end = lexer.lastIndex;
        const token: string = match[0];
        if (/^\s|^%/.test(token)) continue;
        if (token === 'BI') return err(createAppError('UNSUPPORTED_FORMAT', 'This page contains inline image data.'));
        if (token === 'BT' || token === 'ET') inText = token === 'BT';
        if (token === 'Tf') {
          const name: string = operands.at(-2)?.text ?? '';
          encode = fontCache.get(name);
          if (!encode && name.startsWith('/') && !name.includes('#')) {
            const dict: PDFDict | undefined = fonts?.lookupMaybe(PDFName.of(name.slice(1)), PDFDict);
            const base: string | undefined = dict?.lookupMaybe(PDFName.of('BaseFont'), PDFName)?.decodeText();
            const encoding: string | undefined = dict?.get(PDFName.of('Encoding'))?.toString();
            const standard: StandardFonts | undefined = Object.values(StandardFonts).find((item: StandardFonts): boolean => item === base);
            if (standard && standard !== StandardFonts.Symbol && standard !== StandardFonts.ZapfDingbats &&
              encoding === '/WinAnsiEncoding' && !dict?.has(PDFName.of('ToUnicode'))) {
              const font: PDFFont = await doc.embedFont(standard);
              const characters: Set<number> = new Set(font.getCharacterSet());
              encode = (text: string): string | null => Array.from(text).every(
                (character: string): boolean => characters.has(character.codePointAt(0) ?? -1),
              ) ? font.encodeText(text).asString() : null;
            } else if (dict) {
              encode = compositeEncoder(dict);
            }
            if (encode) fontCache.set(name, encode);
          }
        }
        if (inText && (token === 'Tj' || token === 'TJ') && encode) {
          const strings: typeof operands = token === 'Tj' ? operands.slice(-1) : operands.filter(
            (operand: typeof operands[number]): boolean => /^[(<]/.test(operand.text),
          );
          const operand: typeof operands[number] | undefined = strings[0];
          if (strings.length === 1 && operand && /^[(<]/.test(operand.text) && operandHex(operand.text) === encode(original)) {
            matches.push({ stream: streamIndex, offset: operand.offset, length: operand.text.length, encode });
          }
        }
        if (token === 'q' || token === 'Q') encode = undefined;
        if (/^[A-Za-z][A-Za-z*0-9]*$/.test(token)) operands.length = 0;
        else operands.push({ text: token, offset: match.index });
      }
      if (end !== source.length) return err(createAppError('UNSUPPORTED_FORMAT', 'This page uses unsupported PDF text syntax.'));
    }

    const target: TextOperand | undefined = matches[0];
    if (matches.length !== 1 || !target) {
      return err(createAppError('UNSUPPORTED_FORMAT', 'This text cannot be uniquely edited. Split runs, repeated text and some font encodings are unsupported.'));
    }
    const replacementHex: string | null = target.encode(replacement);
    if (replacementHex === null) return err(createAppError('UNSUPPORTED_FORMAT', 'The original font does not contain every character in your replacement.'));
    const source: string = sources[target.stream] ?? '';
    const updated: string = source.slice(0, target.offset) + '<' + replacementHex + '>' + source.slice(target.offset + target.length);
    const streamRef = doc.context.register(doc.context.flateStream(Uint8Array.from(updated, (character: string): number => character.charCodeAt(0))));
    const next: PDFArray = PDFArray.withContext(doc.context);
    streams.forEach((reference: PDFObject, index: number): void => {
      if (index === target.stream) next.push(streamRef);
      else next.push(reference);
    });
    page.node.set(PDFName.of('Contents'), next);
    return ok(await doc.save());
  } catch (error: unknown) {
    return err(toAppError(error, 'FILE_WRITE_FAILED', 'Could not replace the selected PDF text.'));
  }
}
