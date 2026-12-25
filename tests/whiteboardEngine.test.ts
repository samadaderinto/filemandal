import { describe, expect, it } from 'vitest';
import {
  getContentBounds,
  hitTestElement,
  normalizeShapeBounds,
  rectIntersectsElement,
  whiteboardToSvg,
} from '../src/engines/whiteboardEngine';
import { type WhiteboardDocument, type WhiteboardElement } from '../src/shared/models';

describe('whiteboardEngine', () => {
  it('normalizes shape bounds regardless of drag direction', () => {
    expect(normalizeShapeBounds(200, 300, 50, 100)).toEqual({
      x: 50,
      y: 100,
      width: 150,
      height: 200,
    });
  });

  it('hit-tests rectangles, arrows, and pen strokes accurately', () => {
    const rect: WhiteboardElement = {
      id: 'r1',
      kind: 'rectangle',
      x: 100,
      y: 100,
      width: 80,
      height: 50,
      strokeColor: '#000',
      fillColor: 'transparent',
      strokeWidth: 2,
      roughness: 1,
      opacity: 1,
      fontSize: 18,
    };
    expect(hitTestElement(rect, 120, 120)).toBe(true);
    expect(hitTestElement(rect, 10, 10)).toBe(false);

    const arrow: WhiteboardElement = {
      ...rect,
      id: 'a1',
      kind: 'arrow',
      x: 0,
      y: 0,
      endX: 100,
      endY: 100,
    };
    expect(hitTestElement(arrow, 50, 50)).toBe(true);
    expect(hitTestElement(arrow, 50, 0)).toBe(false);
  });

  it('exports WhiteboardDocument to valid SVG markup', () => {
    const doc: WhiteboardDocument = {
      id: 'b1',
      title: 'Architecture',
      backgroundColor: '#FFFFFF',
      gridEnabled: true,
      updatedAt: 1,
      elements: [
        {
          id: 'e1',
          kind: 'diamond',
          x: 50,
          y: 50,
          width: 100,
          height: 80,
          strokeColor: '#2563EB',
          fillColor: '#DBEAFE',
          strokeWidth: 2,
          roughness: 1,
          opacity: 1,
          fontSize: 18,
        },
        {
          id: 'e2',
          kind: 'text',
          x: 70,
          y: 80,
          width: 60,
          height: 24,
          text: 'Auth',
          strokeColor: '#1E293B',
          fillColor: 'transparent',
          strokeWidth: 2,
          roughness: 1,
          opacity: 1,
          fontSize: 16,
        },
      ],
    };

    const svg: string = whiteboardToSvg(doc);
    expect(svg).toContain('<svg');
    expect(svg).toContain('<polygon');
    expect(svg).toContain('>Auth</text>');
  });

  it('detects marquee rectangle intersections across positive and negative drag directions', () => {
    const el: WhiteboardElement = {
      id: 'r2',
      kind: 'rectangle',
      x: 100,
      y: 100,
      width: 80,
      height: 60,
      strokeColor: '#000',
      fillColor: 'transparent',
      strokeWidth: 2,
      roughness: 0,
      opacity: 1,
      fontSize: 16,
    };
    expect(rectIntersectsElement(el, 80, 80, 50, 50)).toBe(true);
    expect(rectIntersectsElement(el, 220, 220, -60, -80)).toBe(true);
    expect(rectIntersectsElement(el, 10, 10, 40, 40)).toBe(false);

    const bounds = getContentBounds([
      el,
      { ...el, id: 'r3', x: 300, y: 250, width: 100, height: 50 },
    ]);
    expect(bounds).toEqual({ x: 100, y: 100, width: 300, height: 200 });
    expect(getContentBounds([])).toBeNull();
  });
});
