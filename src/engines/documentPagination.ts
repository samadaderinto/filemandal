export function nextPageStart(position: number, stride: number, minimumPage: number): number {
  // A marker exactly at a content boundary already starts the next page.
  const boundary: number = Math.ceil(Math.max(0, position - 0.5) / stride);
  return Math.max(minimumPage + 1, boundary) * stride;
}

export function splitHtmlAtPageBreaks(html: string): string[] {
  return html.split(/<hr\b(?=[^>]*\bdata-page-break\s*=\s*(?:"true"|'true'|true(?=\s|\/?>)))[^>]*>/gi);
}

export interface PageBlock {
  readonly position: number;
  readonly top: number;
  readonly bottom: number;
  readonly kind: 'content' | 'break';
}

export interface PageSpacer {
  readonly position: number;
  readonly kind: PageBlock['kind'];
  readonly height: number;
}

export interface PageLayout {
  readonly pageCount: number;
  readonly spacers: readonly PageSpacer[];
}

export function paginateBlocks(
  blocks: readonly PageBlock[],
  stride: number,
  contentHeight: number,
): PageLayout {
  const spacers: PageSpacer[] = [];
  let offset: number = 0;
  let page: number = 0;
  for (const [index, block] of blocks.entries()) {
    const top: number = block.top + offset;
    const bottom: number = block.bottom + offset;
    const pageTop: number = page * stride;
    const pageBottom: number = pageTop + contentHeight;
    let height: number = 0;
    if (block.kind === 'break') {
      const start: number = nextPageStart(top, stride, page);
      const followingGap: number = Math.max(0, (blocks[index + 1]?.top ?? block.bottom) - block.bottom);
      height = Math.max(0, start - top - followingGap);
      page = Math.round(start / stride);
    } else if (bottom > pageBottom + 0.5) {
      if (bottom - top <= contentHeight && top < (page + 1) * stride) {
        page += 1;
        height = page * stride - top;
      } else {
        page = Math.max(page, Math.floor(Math.max(0, bottom - 1) / stride));
      }
    }
    if (height > 0) {
      spacers.push({ position: block.position, kind: block.kind, height });
      offset += height;
    }
  }
  return { pageCount: page + 1, spacers };
}
