import {
  type WhiteboardDocument,
  type WhiteboardElement,
  type WhiteboardPoint,
} from '../shared/models';

export interface NormalizedBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export function normalizeShapeBounds(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): NormalizedBounds {
  return {
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    width: Math.abs(x2 - x1),
    height: Math.abs(y2 - y1),
  };
}

function seedHash(id: string): number {
  let h: number = 2166136261;
  for (let i: number = 0; i < id.length; i += 1) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 1000;
}

function jitterOffset(seed: number, step: number, roughness: 0 | 1): number {
  if (roughness === 0) return 0;
  const val: number = Math.sin(seed * 0.37 + step * 1.91) * 1.8;
  return val;
}

function distanceToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx: number = x2 - x1;
  const dy: number = y2 - y1;
  const lenSq: number = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  const t: number = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export function hitTestElement(el: WhiteboardElement, px: number, py: number): boolean {
  const pad: number = 8;
  if (el.kind === 'line' || el.kind === 'arrow') {
    const ex: number = el.endX ?? el.x + el.width;
    const ey: number = el.endY ?? el.y + el.height;
    return distanceToSegment(px, py, el.x, el.y, ex, ey) <= pad;
  }
  if (el.kind === 'pen' && el.points && el.points.length > 0) {
    for (let i: number = 1; i < el.points.length; i += 1) {
      const p1: WhiteboardPoint | undefined = el.points[i - 1];
      const p2: WhiteboardPoint | undefined = el.points[i];
      if (p1 && p2 && distanceToSegment(px, py, p1.x, p1.y, p2.x, p2.y) <= pad) {
        return true;
      }
    }
    return false;
  }
  return (
    px >= el.x - pad &&
    px <= el.x + el.width + pad &&
    py >= el.y - pad &&
    py <= el.y + el.height + pad
  );
}

const imageCache: Map<string, HTMLImageElement> = new Map<string, HTMLImageElement>();

export function getElementBounds(el: WhiteboardElement): {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
} {
  if (el.kind === 'line' || el.kind === 'arrow') {
    const ex: number = el.endX ?? el.x + el.width;
    const ey: number = el.endY ?? el.y + el.height;
    return {
      x: Math.min(el.x, ex),
      y: Math.min(el.y, ey),
      width: Math.max(12, Math.abs(ex - el.x)),
      height: Math.max(12, Math.abs(ey - el.y)),
    };
  }
  return {
    x: el.x,
    y: el.y,
    width: Math.max(20, el.width),
    height: Math.max(20, el.height),
  };
}

export function rectIntersectsElement(
  el: WhiteboardElement,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
): boolean {
  const normX: number = rw < 0 ? rx + rw : rx;
  const normY: number = rh < 0 ? ry + rh : ry;
  const normW: number = Math.abs(rw);
  const normH: number = Math.abs(rh);
  const b = getElementBounds(el);
  return !(
    b.x + b.width < normX ||
    b.x > normX + normW ||
    b.y + b.height < normY ||
    b.y > normY + normH
  );
}

function drawSketchyLine(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  seed: number,
  roughness: 0 | 1,
): void {
  const passes: number = roughness === 1 ? 2 : 1;
  for (let p: number = 0; p < passes; p += 1) {
    const midX: number = (x1 + x2) / 2 + jitterOffset(seed, p + 1, roughness);
    const midY: number = (y1 + y2) / 2 + jitterOffset(seed, p + 2, roughness);
    ctx.beginPath();
    ctx.moveTo(
      x1 + jitterOffset(seed, p + 3, roughness) * 0.5,
      y1 + jitterOffset(seed, p + 4, roughness) * 0.5,
    );
    ctx.quadraticCurveTo(
      midX,
      midY,
      x2 + jitterOffset(seed, p + 5, roughness) * 0.5,
      y2 + jitterOffset(seed, p + 6, roughness) * 0.5,
    );
    ctx.stroke();
  }
}

function drawArrowhead(
  ctx: CanvasRenderingContext2D,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  size: number,
): void {
  const angle: number = Math.atan2(toY - fromY, toX - fromX);
  const spread: number = Math.PI / 7;
  ctx.beginPath();
  ctx.moveTo(toX, toY);
  ctx.lineTo(toX - size * Math.cos(angle - spread), toY - size * Math.sin(angle - spread));
  ctx.moveTo(toX, toY);
  ctx.lineTo(toX - size * Math.cos(angle + spread), toY - size * Math.sin(angle + spread));
  ctx.stroke();
}

export interface MarqueeRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export function getContentBounds(
  elements: ReadonlyArray<WhiteboardElement>,
): { readonly x: number; readonly y: number; readonly width: number; readonly height: number } | null {
  if (elements.length === 0) return null;
  let minX: number = Infinity;
  let minY: number = Infinity;
  let maxX: number = -Infinity;
  let maxY: number = -Infinity;
  for (const el of elements) {
    const b = getElementBounds(el);
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x + b.width > maxX) maxX = b.x + b.width;
    if (b.y + b.height > maxY) maxY = b.y + b.height;
  }
  return {
    x: minX,
    y: minY,
    width: Math.max(40, maxX - minX),
    height: Math.max(40, maxY - minY),
  };
}

function buildCanvasFont(el: WhiteboardElement, sizeOverride?: number): string {
  const style: string = el.italic ? 'italic ' : '';
  const weight: string = el.bold === false ? '400 ' : el.bold ? '700 ' : '600 ';
  const size: number = sizeOverride ?? el.fontSize;
  const fam: string = el.fontFamily ?? '"Comic Sans MS", "Segoe Print", sans-serif';
  return `${style}${weight}${size}px ${fam}`;
}

function drawTextDecorations(
  ctx: CanvasRenderingContext2D,
  line: string,
  x: number,
  y: number,
  fontSize: number,
  align: CanvasTextAlign,
  underline?: boolean,
  strikethrough?: boolean,
): void {
  if (!underline && !strikethrough) return;
  const metrics = ctx.measureText(line);
  const w: number = metrics.width;
  const startX: number = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
  ctx.save();
  ctx.lineWidth = Math.max(1, fontSize * 0.08);
  ctx.setLineDash([]);
  if (underline) {
    ctx.beginPath();
    ctx.moveTo(startX, y + fontSize * 0.12);
    ctx.lineTo(startX + w, y + fontSize * 0.12);
    ctx.stroke();
  }
  if (strikethrough) {
    ctx.beginPath();
    ctx.moveTo(startX, y - fontSize * 0.3);
    ctx.lineTo(startX + w, y - fontSize * 0.3);
    ctx.stroke();
  }
  ctx.restore();
}

export function renderWhiteboardToCanvas(
  canvas: HTMLCanvasElement,
  doc: WhiteboardDocument,
  selectedIdsInput: ReadonlySet<string> | string | null,
  pan: WhiteboardPoint,
  zoom: number,
  marqueeRect?: MarqueeRect | null,
  laserTrail?: ReadonlyArray<WhiteboardPoint>,
): void {
  const ctx: CanvasRenderingContext2D | null = canvas.getContext('2d');
  if (!ctx) return;

  const selectedSet: ReadonlySet<string> =
    typeof selectedIdsInput === 'string'
      ? new Set<string>([selectedIdsInput])
      : selectedIdsInput === null
        ? new Set<string>()
        : selectedIdsInput;

  const w: number = canvas.width;
  const h: number = canvas.height;
  ctx.save();
  ctx.fillStyle = doc.backgroundColor;
  ctx.fillRect(0, 0, w, h);

  if (doc.gridEnabled) {
    const step: number = Math.max(12, 24 * zoom);
    const offsetX: number = ((pan.x * zoom) % step + step) % step;
    const offsetY: number = ((pan.y * zoom) % step + step) % step;
    ctx.fillStyle = 'rgba(148, 163, 184, 0.35)';
    for (let gx: number = offsetX; gx < w; gx += step) {
      for (let gy: number = offsetY; gy < h; gy += step) {
        ctx.fillRect(gx, gy, 1.5, 1.5);
      }
    }
  }

  ctx.translate(pan.x * zoom, pan.y * zoom);
  ctx.scale(zoom, zoom);

  for (const el of doc.elements) {
    const seed: number = seedHash(el.id);
    ctx.save();
    if (el.rotation && el.rotation !== 0) {
      const bounds = getElementBounds(el);
      const rcx: number = bounds.x + bounds.width / 2;
      const rcy: number = bounds.y + bounds.height / 2;
      ctx.translate(rcx, rcy);
      ctx.rotate(el.rotation);
      ctx.translate(-rcx, -rcy);
    }
    if (el.flippedH) {
      const bounds = getElementBounds(el);
      const fcx: number = bounds.x + bounds.width / 2;
      ctx.translate(fcx, 0);
      ctx.scale(-1, 1);
      ctx.translate(-fcx, 0);
    }
    ctx.globalAlpha = el.opacity;
    ctx.strokeStyle = el.strokeColor;
    ctx.fillStyle = el.fillColor;
    ctx.lineWidth = el.strokeWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (el.strokeStyle === 'dashed') {
      ctx.setLineDash([10, 6]);
    } else if (el.strokeStyle === 'dotted') {
      ctx.setLineDash([2, 5]);
    } else {
      ctx.setLineDash([]);
    }

    if (el.kind === 'frame') {
      ctx.save();
      ctx.strokeStyle = el.strokeColor || '#64748B';
      ctx.fillStyle = el.fillColor === 'transparent' ? 'rgba(241, 245, 249, 0.35)' : el.fillColor;
      ctx.setLineDash([8, 5]);
      ctx.lineWidth = Math.max(1.5, el.strokeWidth);
      ctx.fillRect(el.x, el.y, el.width, el.height);
      ctx.strokeRect(el.x, el.y, el.width, el.height);
      ctx.setLineDash([]);
      ctx.fillStyle = el.strokeColor || '#475569';
      ctx.font = '600 12px Inter, sans-serif';
      ctx.fillText(el.text || 'Frame', el.x + 8, el.y - 6);
      ctx.restore();
    } else if (el.kind === 'rectangle') {
      const customRadius: number = el.cornerRadius ?? (el.rounded ? Math.min(18, Math.min(el.width, el.height) * 0.25) : 0);
      if (customRadius > 0 && typeof ctx.roundRect === 'function') {
        ctx.beginPath();
        ctx.roundRect(el.x, el.y, el.width, el.height, customRadius);
        if (el.fillColor !== 'transparent') {
          ctx.fill();
        }
        ctx.stroke();
      } else {
        if (el.fillColor !== 'transparent') {
          ctx.fillRect(el.x, el.y, el.width, el.height);
        }
        drawSketchyLine(ctx, el.x, el.y, el.x + el.width, el.y, seed + 1, el.roughness);
        drawSketchyLine(ctx, el.x + el.width, el.y, el.x + el.width, el.y + el.height, seed + 2, el.roughness);
        drawSketchyLine(ctx, el.x + el.width, el.y + el.height, el.x, el.y + el.height, seed + 3, el.roughness);
        drawSketchyLine(ctx, el.x, el.y + el.height, el.x, el.y, seed + 4, el.roughness);
      }
    } else if (el.kind === 'image' && el.imageDataUrl) {
      let img: HTMLImageElement | undefined = imageCache.get(el.imageDataUrl);
      if (!img) {
        img = new Image();
        img.src = el.imageDataUrl;
        imageCache.set(el.imageDataUrl, img);
      }
      if (img.complete && img.naturalWidth > 0) {
        ctx.drawImage(img, el.x, el.y, el.width, el.height);
      } else {
        ctx.strokeRect(el.x, el.y, el.width, el.height);
      }
    } else if (el.kind === 'diamond') {
      const cx: number = el.x + el.width / 2;
      const cy: number = el.y + el.height / 2;
      if (el.fillColor !== 'transparent') {
        ctx.beginPath();
        ctx.moveTo(cx, el.y);
        ctx.lineTo(el.x + el.width, cy);
        ctx.lineTo(cx, el.y + el.height);
        ctx.lineTo(el.x, cy);
        ctx.closePath();
        ctx.fill();
      }
      drawSketchyLine(ctx, cx, el.y, el.x + el.width, cy, seed + 1, el.roughness);
      drawSketchyLine(ctx, el.x + el.width, cy, cx, el.y + el.height, seed + 2, el.roughness);
      drawSketchyLine(ctx, cx, el.y + el.height, el.x, cy, seed + 3, el.roughness);
      drawSketchyLine(ctx, el.x, cy, cx, el.y, seed + 4, el.roughness);
    } else if (el.kind === 'ellipse') {
      const cx: number = el.x + el.width / 2;
      const cy: number = el.y + el.height / 2;
      const rx: number = Math.max(2, el.width / 2);
      const ry: number = Math.max(2, el.height / 2);
      if (el.fillColor !== 'transparent') {
        ctx.beginPath();
        ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      const passes: number = el.roughness === 1 ? 2 : 1;
      for (let p: number = 0; p < passes; p += 1) {
        ctx.beginPath();
        ctx.ellipse(
          cx + jitterOffset(seed, p, el.roughness) * 0.5,
          cy + jitterOffset(seed, p + 3, el.roughness) * 0.5,
          rx,
          ry,
          0,
          0,
          Math.PI * 2,
        );
        ctx.stroke();
      }
    } else if (el.kind === 'line' || el.kind === 'arrow') {
      const ex: number = el.endX ?? el.x + el.width;
      const ey: number = el.endY ?? el.y + el.height;
      drawSketchyLine(ctx, el.x, el.y, ex, ey, seed, el.roughness);
      if (el.kind === 'arrow') {
        drawArrowhead(ctx, el.x, el.y, ex, ey, Math.max(10, el.strokeWidth * 3.5));
      }
    } else if (el.kind === 'pen' && el.points && el.points.length > 0) {
      ctx.beginPath();
      const first: WhiteboardPoint | undefined = el.points[0];
      if (first) {
        ctx.moveTo(first.x, first.y);
        for (let i: number = 1; i < el.points.length; i += 1) {
          const prev: WhiteboardPoint | undefined = el.points[i - 1];
          const curr: WhiteboardPoint | undefined = el.points[i];
          if (prev && curr) {
            const midX: number = (prev.x + curr.x) / 2;
            const midY: number = (prev.y + curr.y) / 2;
            ctx.quadraticCurveTo(prev.x, prev.y, midX, midY);
          }
        }
        ctx.stroke();
      }
    } else if (el.kind === 'text') {
      ctx.fillStyle = el.strokeColor;
      ctx.font = buildCanvasFont(el);
      const align: CanvasTextAlign = el.textAlign ?? 'left';
      ctx.textAlign = align;
      const anchorX: number =
        align === 'center' ? el.x + el.width / 2 : align === 'right' ? el.x + el.width : el.x;
      const lines: string[] = (el.text ?? '').split('\n');
      lines.forEach((line: string, idx: number) => {
        const lineY: number = el.y + el.fontSize * (idx + 1);
        ctx.fillText(line, anchorX, lineY);
        drawTextDecorations(ctx, line, anchorX, lineY, el.fontSize, align, el.underline, el.strikethrough);
      });
      ctx.textAlign = 'start';
    }

    if (selectedSet.has(el.id)) {
      ctx.globalAlpha = 1;
      ctx.strokeStyle = el.groupId ? '#8B5CF6' : '#3B82F6';
      ctx.lineWidth = 1.5 / zoom;
      ctx.setLineDash([5 / zoom, 4 / zoom]);
      const bx: number = el.kind === 'line' || el.kind === 'arrow' ? Math.min(el.x, el.endX ?? el.x) : el.x;
      const by: number = el.kind === 'line' || el.kind === 'arrow' ? Math.min(el.y, el.endY ?? el.y) : el.y;
      const bw: number =
        el.kind === 'line' || el.kind === 'arrow'
          ? Math.max(12, Math.abs((el.endX ?? el.x) - el.x))
          : Math.max(20, el.width);
      const bh: number =
        el.kind === 'line' || el.kind === 'arrow'
          ? Math.max(12, Math.abs((el.endY ?? el.y) - el.y))
          : Math.max(20, el.height);
      ctx.strokeRect(bx - 6, by - 6, bw + 12, bh + 12);
      ctx.setLineDash([]);
      if (selectedSet.size === 1) {
        ctx.fillStyle = '#2563EB';
        ctx.fillRect(bx + bw + 1, by + bh + 1, 10, 10);
      }
    }

    if (
      el.kind !== 'text' &&
      el.kind !== 'image' &&
      el.kind !== 'frame' &&
      el.text &&
      el.text.trim().length > 0
    ) {
      ctx.globalAlpha = el.opacity;
      ctx.fillStyle = el.strokeColor;
      const sz: number = Math.max(12, el.fontSize - 2);
      ctx.font = buildCanvasFont(el, sz);
      const align: CanvasTextAlign = el.textAlign ?? 'center';
      ctx.textAlign = align;
      ctx.textBaseline = 'middle';
      const anchorX: number =
        align === 'left' ? el.x + 12 : align === 'right' ? el.x + el.width - 12 : el.x + el.width / 2;
      const centerY: number = el.y + el.height / 2;
      ctx.fillText(el.text, anchorX, centerY);
      drawTextDecorations(ctx, el.text, anchorX, centerY + sz * 0.35, sz, align, el.underline, el.strikethrough);
      ctx.textAlign = 'start';
      ctx.textBaseline = 'alphabetic';
    }

    ctx.restore();
  }

  if (laserTrail && laserTrail.length > 1) {
    ctx.save();
    ctx.strokeStyle = '#EF4444';
    ctx.lineWidth = 4 / zoom;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.shadowColor = 'rgba(239, 68, 68, 0.85)';
    ctx.shadowBlur = 10;
    ctx.beginPath();
    const firstLaser = laserTrail[0];
    if (firstLaser) {
      ctx.moveTo(firstLaser.x, firstLaser.y);
      for (let i: number = 1; i < laserTrail.length; i += 1) {
        const pt = laserTrail[i];
        if (pt) ctx.lineTo(pt.x, pt.y);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  if (marqueeRect && (Math.abs(marqueeRect.width) > 2 || Math.abs(marqueeRect.height) > 2)) {
    ctx.save();
    ctx.strokeStyle = '#2563EB';
    ctx.fillStyle = 'rgba(37, 99, 235, 0.1)';
    ctx.lineWidth = 1.5 / zoom;
    ctx.setLineDash([4 / zoom, 3 / zoom]);
    ctx.fillRect(marqueeRect.x, marqueeRect.y, marqueeRect.width, marqueeRect.height);
    ctx.strokeRect(marqueeRect.x, marqueeRect.y, marqueeRect.width, marqueeRect.height);
    ctx.restore();
  }

  ctx.restore();
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function whiteboardToSvg(doc: WhiteboardDocument): string {
  const width: number = 1400;
  const height: number = 900;
  const svgParts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect width="100%" height="100%" fill="${escapeXml(doc.backgroundColor)}"/>`,
  ];

  for (const el of doc.elements) {
    const fill: string = el.fillColor === 'transparent' ? 'none' : escapeXml(el.fillColor);
    const stroke: string = escapeXml(el.strokeColor);
    if (el.kind === 'rectangle') {
      svgParts.push(
        `<rect x="${el.x}" y="${el.y}" width="${el.width}" height="${el.height}" fill="${fill}" stroke="${stroke}" stroke-width="${el.strokeWidth}" opacity="${el.opacity}"/>`,
      );
    } else if (el.kind === 'image' && el.imageDataUrl && /^data:image\/(?:png|jpe?g|webp|gif);base64,/i.test(el.imageDataUrl)) {
      svgParts.push(
        `<image x="${el.x}" y="${el.y}" width="${el.width}" height="${el.height}" href="${escapeXml(el.imageDataUrl)}" opacity="${el.opacity}"/>`,
      );
    } else if (el.kind === 'frame') {
      svgParts.push(
        `<rect x="${el.x}" y="${el.y}" width="${el.width}" height="${el.height}" fill="${fill}" stroke="${stroke}" stroke-width="${el.strokeWidth}" opacity="${el.opacity}"/>`,
      );
    } else if (el.kind === 'ellipse') {
      const cx: number = el.x + el.width / 2;
      const cy: number = el.y + el.height / 2;
      svgParts.push(
        `<ellipse cx="${cx}" cy="${cy}" rx="${el.width / 2}" ry="${el.height / 2}" fill="${fill}" stroke="${stroke}" stroke-width="${el.strokeWidth}" opacity="${el.opacity}"/>`,
      );
    } else if (el.kind === 'diamond') {
      const cx: number = el.x + el.width / 2;
      const cy: number = el.y + el.height / 2;
      const pts: string = `${cx},${el.y} ${el.x + el.width},${cy} ${cx},${el.y + el.height} ${el.x},${cy}`;
      svgParts.push(
        `<polygon points="${pts}" fill="${fill}" stroke="${stroke}" stroke-width="${el.strokeWidth}" opacity="${el.opacity}"/>`,
      );
    } else if (el.kind === 'line' || el.kind === 'arrow') {
      const ex: number = el.endX ?? el.x + el.width;
      const ey: number = el.endY ?? el.y + el.height;
      svgParts.push(
        `<line x1="${el.x}" y1="${el.y}" x2="${ex}" y2="${ey}" stroke="${stroke}" stroke-width="${el.strokeWidth}" opacity="${el.opacity}"/>`,
      );
    } else if (el.kind === 'pen' && el.points && el.points.length > 0) {
      const d: string = el.points
        .map((pt: WhiteboardPoint, i: number) => `${i === 0 ? 'M' : 'L'}${pt.x} ${pt.y}`)
        .join(' ');
      svgParts.push(
        `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${el.strokeWidth}" stroke-linecap="round" opacity="${el.opacity}"/>`,
      );
    } else if (el.kind === 'text') {
      const lines = (el.text ?? '').split('\n');
      const inner =
        lines.length <= 1
          ? escapeXml(el.text ?? '')
          : lines
              .map(
                (line, idx) =>
                  `<tspan x="${el.x}" dy="${idx === 0 ? 0 : el.fontSize * 1.2}">${escapeXml(line)}</tspan>`,
              )
              .join('');
      svgParts.push(
        `<text x="${el.x}" y="${el.y + el.fontSize}" fill="${stroke}" font-size="${el.fontSize}" font-family="sans-serif" opacity="${el.opacity}">${inner}</text>`,
      );
    }
  }

  svgParts.push('</svg>');
  return svgParts.join('\n');
}
