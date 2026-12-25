export interface PageDimensions {
  readonly width: number;
  readonly height: number;
}

export function fitPdfScale(viewer: PageDimensions, page: PageDimensions, mode: 'width' | 'page'): number {
  const widthScale: number = viewer.width ? (viewer.width - 50) / page.width : 1;
  const heightScale: number = mode === 'page' && viewer.height ? (viewer.height - 95) / page.height : Infinity;
  return Math.max(0.05, Math.min(2.2, widthScale, heightScale));
}
