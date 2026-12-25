export interface PdfTextAppearance {
  readonly fontFamily: string;
  readonly fontWeight: number;
  readonly fontStyle: 'normal' | 'italic';
  readonly ascent: number;
}

export function pdfTextAppearance(font: unknown, fallbackFamily: string, ascent: number | undefined): PdfTextAppearance {
  const data: Readonly<Record<string, unknown>> = typeof font === 'object' && font !== null
    ? font as Readonly<Record<string, unknown>> : {};
  const name: string = typeof data['name'] === 'string' ? data['name'].replace(/^[A-Z]{6}\+/, '') : '';
  const family: string = name.replace(/[-,](?:bolditalic|boldoblique|semibolditalic|semibold|bold|oblique|italic|regular|roman|black|medium)(?:mt)?$/i, '')
    .replace(/^ArialMT$/i, 'Arial').replace(/[^\w .-]/g, '');
  const pdfFallback: string = /^(sans-serif|serif|monospace)$/.test(fallbackFamily) ? fallbackFamily : 'sans-serif';
  const system: unknown = data['systemFontInfo'];
  const systemFamily: string | undefined = typeof system === 'object' && system !== null &&
    'css' in system && typeof system.css === 'string' ? system.css : undefined;
  let fontFamily: string = systemFamily || (family ? `"${family}", ${pdfFallback}` : pdfFallback);
  if (/^Times(?:[-,]|$)/i.test(name)) fontFamily = '"Times New Roman", Times, serif';
  if (/^Helvetica(?:[-,]|$)/i.test(name)) fontFamily = 'Arial, Helvetica, sans-serif';
  if (/^Courier(?:[-,]|$)/i.test(name)) fontFamily = '"Courier New", Courier, monospace';
  return {
    fontFamily,
    fontWeight: data['black'] === true || /black/i.test(name) ? 900 : data['bold'] === true || /bold/i.test(name) ? 700 : 400,
    fontStyle: data['italic'] === true || /italic|oblique/i.test(name) ? 'italic' : 'normal',
    ascent: typeof ascent === 'number' && Number.isFinite(ascent) && ascent > 0 && ascent < 2 ? ascent : 0.84,
  };
}
