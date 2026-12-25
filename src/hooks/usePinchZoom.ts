import { useEffect, useRef, type RefObject } from 'react';

interface UsePinchZoomOptions {
  readonly containerRef: RefObject<HTMLElement | null>;
  readonly enabled: boolean;
  readonly currentZoom: number;
  readonly minZoom: number;
  readonly maxZoom: number;
  readonly onZoom: (nextZoom: number) => void;
}

export function clampPinchZoom(value: number, minZoom: number, maxZoom: number): number {
  const clamped: number = Math.max(minZoom, Math.min(maxZoom, value));
  return clamped;
}

export function usePinchZoom({
  containerRef,
  enabled,
  currentZoom,
  minZoom,
  maxZoom,
  onZoom,
}: UsePinchZoomOptions): void {
  const zoomRef = useRef<number>(currentZoom);
  useEffect((): void => { zoomRef.current = currentZoom; }, [currentZoom]);
  const onZoomRef = useRef<(nextZoom: number) => void>(onZoom);
  onZoomRef.current = onZoom;

  useEffect((): (() => void) | undefined => {
    const el: HTMLElement | null = containerRef.current;
    if (!el || !enabled) return undefined;

    let frame: number | undefined;
    const queueZoom = (value: number): void => {
      if (value === zoomRef.current) return;
      zoomRef.current = value;
      if (frame !== undefined) return;
      frame = window.requestAnimationFrame((): void => {
        frame = undefined;
        onZoomRef.current(zoomRef.current);
      });
    };
    const handleWheel = (e: WheelEvent): void => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      // macOS trackpad pinch-out (separating fingers) sends negative deltaY; pinch-in sends positive deltaY.
      const factor: number = Math.exp(-e.deltaY * 0.008);
      const nextZoom: number = clampPinchZoom(zoomRef.current * factor, minZoom, maxZoom);
      queueZoom(nextZoom);
    };

    let gestureStartZoom = zoomRef.current;
    const handleGestureStart = (e: Event): void => {
      e.preventDefault();
      gestureStartZoom = zoomRef.current;
    };
    const handleGestureChange = (e: Event): void => {
      e.preventDefault();
      const scale: unknown = (e as { readonly scale?: unknown }).scale;
      if (typeof scale === 'number' && Number.isFinite(scale) && scale > 0) {
        const nextZoom: number = clampPinchZoom(gestureStartZoom * scale, minZoom, maxZoom);
        queueZoom(nextZoom);
      }
    };

    el.addEventListener('wheel', handleWheel, { passive: false });
    el.addEventListener('gesturestart', handleGestureStart);
    el.addEventListener('gesturechange', handleGestureChange);
    return (): void => {
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      el.removeEventListener('wheel', handleWheel);
      el.removeEventListener('gesturestart', handleGestureStart);
      el.removeEventListener('gesturechange', handleGestureChange);
    };
  }, [containerRef, enabled, minZoom, maxZoom]);
}
