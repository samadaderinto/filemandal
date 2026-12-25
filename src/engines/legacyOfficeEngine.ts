export function extractLegacyBinaryText(bytes: Uint8Array): ReadonlyArray<string> {
  const lines: string[] = [];
  const seen = new Set<string>();

  // Extract UTF-16LE runs (common in OLE2 .xls / .ppt / .doc)
  let current = '';
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    const lo: number = bytes[i] ?? 0;
    const hi: number = bytes[i + 1] ?? 0;
    if (hi === 0 && ((lo >= 32 && lo <= 126) || lo === 9)) {
      current += String.fromCharCode(lo);
    } else {
      const trimmed: string = current.trim();
      if (trimmed.length >= 3 && /[a-zA-Z0-9]/.test(trimmed) && !seen.has(trimmed)) {
        seen.add(trimmed);
        lines.push(trimmed);
      }
      current = '';
    }
  }
  const tail: string = current.trim();
  if (tail.length >= 3 && /[a-zA-Z0-9]/.test(tail) && !seen.has(tail)) {
    seen.add(tail);
    lines.push(tail);
  }

  // Fallback ASCII runs if UTF-16LE yielded very little
  if (lines.length < 3) {
    let ascii = '';
    for (let i = 0; i < bytes.length; i += 1) {
      const b: number = bytes[i] ?? 0;
      if (b >= 32 && b <= 126) {
        ascii += String.fromCharCode(b);
      } else {
        const trimmed: string = ascii.trim();
        if (
          trimmed.length >= 4 &&
          /[a-zA-Z0-9]{2,}/.test(trimmed) &&
          !/^(?:Root Entry|Workbook|SummaryInformation|DocumentSummaryInformation|PowerPoint Document|WordDocument)$/i.test(trimmed) &&
          !seen.has(trimmed)
        ) {
          seen.add(trimmed);
          lines.push(trimmed);
        }
        ascii = '';
      }
    }
  }

  return lines.slice(0, 500);
}

export function legacyXlsToSheetCells(bytes: Uint8Array): Record<string, { readonly raw: string }> {
  const lines: ReadonlyArray<string> = extractLegacyBinaryText(bytes);
  const cells: Record<string, { readonly raw: string }> = {};
  lines.forEach((line: string, idx: number): void => {
    cells[`A${idx + 1}`] = { raw: line };
  });
  return cells;
}

export function legacyDocBytesToPlainHtml(bytes: Uint8Array): string {
  const lines: ReadonlyArray<string> = extractLegacyBinaryText(bytes);
  if (lines.length === 0) return '<p></p>';
  return lines
    .map((line: string): string =>
      `<p>${line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`,
    )
    .join('');
}
