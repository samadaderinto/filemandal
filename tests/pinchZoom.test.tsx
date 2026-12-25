import React, { useRef, useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { clampPinchZoom, usePinchZoom } from '../src/hooks/usePinchZoom';

const PinchViewer: React.FC = () => {
  const ref = useRef<HTMLDivElement | null>(null);
  const [zoom, setZoom] = useState<number>(1);
  usePinchZoom({
    containerRef: ref,
    enabled: true,
    currentZoom: zoom,
    minZoom: 0.4,
    maxZoom: 3.0,
    onZoom: setZoom,
  });
  return (
    <div ref={ref} data-testid="pinch-viewer">
      {Math.round(zoom * 100)}%
    </div>
  );
};

describe('usePinchZoom', () => {
  it('zooms in on trackpad pinch-out (negative deltaY with ctrlKey) and out on pinch-in', async (): Promise<void> => {
    render(<PinchViewer />);
    const viewer = screen.getByTestId('pinch-viewer');
    expect(viewer).toHaveTextContent('100%');

    // Pinch out (separating fingers -> negative deltaY with ctrlKey)
    fireEvent.wheel(viewer, { deltaY: -40, ctrlKey: true });
    await waitFor((): void => { expect(viewer).not.toHaveTextContent('100%'); });
    const afterZoomIn = Number.parseInt(viewer.textContent?.replace('%', '') ?? '100', 10);
    expect(afterZoomIn).toBeGreaterThan(100);

    // Pinch in (bringing fingers together -> positive deltaY with ctrlKey)
    fireEvent.wheel(viewer, { deltaY: 80, ctrlKey: true });
    await waitFor((): void => { expect(viewer.textContent).not.toBe(`${afterZoomIn}%`); });
    const afterZoomOut = Number.parseInt(viewer.textContent?.replace('%', '') ?? '100', 10);
    expect(afterZoomOut).toBeLessThan(afterZoomIn);
  });

  it('ignores normal scroll wheel events without ctrlKey and clamps zoom bounds', () => {
    render(<PinchViewer />);
    const viewer = screen.getByTestId('pinch-viewer');
    fireEvent.wheel(viewer, { deltaY: -100, ctrlKey: false });
    expect(viewer).toHaveTextContent('100%');

    expect(clampPinchZoom(1.001, 0.4, 3)).toBe(1.001);
    expect(clampPinchZoom(5, 0.4, 3.0)).toBe(3.0);
    expect(clampPinchZoom(0.1, 0.4, 3.0)).toBe(0.4);
  });
});
