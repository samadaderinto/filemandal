import { useEffect, useLayoutEffect, useState, type RefObject } from 'react';

/** Resize existing canvases immediately, keeping the same page point under the viewport center. */
export function usePdfZoom(viewerRef: RefObject<HTMLElement | null>, scale: number): number {
  const [rasterScale, setRasterScale] = useState<number>(scale);
  useLayoutEffect((): void => {
    const viewer: HTMLElement | null = viewerRef.current;
    if (!viewer) return;
    const bounds: DOMRect = viewer.getBoundingClientRect();
    const x: number = bounds.left + viewer.clientWidth / 2;
    const y: number = bounds.top + viewer.clientHeight / 2;
    const page: HTMLCanvasElement | null | undefined = document.elementFromPoint?.(x, y)?.closest('canvas');
    const before: DOMRect | undefined = page && viewer.contains(page) ? page.getBoundingClientRect() : undefined;
    viewer.style.setProperty('--pdf-display-scale', String(scale));
    if (before && page && before.width > 0 && before.height > 0) {
      const after: DOMRect = page.getBoundingClientRect();
      viewer.scrollLeft += after.left - x + (x - before.left) * after.width / before.width;
      viewer.scrollTop += after.top - y + (y - before.top) * after.height / before.height;
    }
  }, [viewerRef, scale]);

  useEffect((): (() => void) | undefined => {
    if (rasterScale === scale) return undefined;
    const timer: number = window.setTimeout((): void => setRasterScale(scale), 180);
    return (): void => window.clearTimeout(timer);
  }, [scale, rasterScale]);
  return rasterScale;
}
