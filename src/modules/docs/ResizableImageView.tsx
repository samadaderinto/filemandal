import React, { useRef, useState } from 'react';
import { type NodeViewProps, NodeViewWrapper } from '@tiptap/react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Check,
  Crop,
  FlipHorizontal,
  RotateCw,
  Trash2,
  X,
} from 'lucide-react';
import {
  cropDataUrlImage,
  type CropPercentages,
  transformDataUrlImage,
} from '../../engines/imageEngine';

type ImageAlign = 'left' | 'center' | 'right';

export const ResizableImageView: React.FC<NodeViewProps> = ({
  node,
  selected,
  updateAttributes,
  deleteNode,
}) => {
  const src: string = typeof node.attrs['src'] === 'string' ? node.attrs['src'] : '';
  const alt: string = typeof node.attrs['alt'] === 'string' ? node.attrs['alt'] : '';
  const width: string = typeof node.attrs['width'] === 'string' ? node.attrs['width'] : '100%';
  const align: ImageAlign =
    node.attrs['align'] === 'center' || node.attrs['align'] === 'right'
      ? (node.attrs['align'] as ImageAlign)
      : 'left';

  const [isCropping, setIsCropping] = useState<boolean>(false);
  const [crop, setCrop] = useState<CropPercentages>({
    topPct: 0,
    rightPct: 0,
    bottomPct: 0,
    leftPct: 0,
  });
  const [cropError, setCropError] = useState<string | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  const handleResizeMouseDown = (e: React.MouseEvent<HTMLButtonElement>): void => {
    e.preventDefault();
    e.stopPropagation();
    const startX: number = e.clientX;
    const startWidth: number = imgRef.current?.getBoundingClientRect().width ?? 320;

    const onMouseMove = (moveEvent: MouseEvent): void => {
      const nextPx: number = Math.max(80, Math.round(startWidth + (moveEvent.clientX - startX)));
      updateAttributes({ width: `${nextPx}px` });
    };

    const onMouseUp = (): void => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  };

  const handleApplyCrop = async (): Promise<void> => {
    const res = await cropDataUrlImage(src, crop);
    if (!res.ok) {
      setCropError(res.error.message);
      return;
    }
    updateAttributes({ src: res.value });
    setIsCropping(false);
    setCrop({ topPct: 0, rightPct: 0, bottomPct: 0, leftPct: 0 });
    setCropError(null);
  };

  const wrapperJustify: string =
    align === 'center' ? 'justify-center' : align === 'right' ? 'justify-end' : 'justify-start';
  const floatStyle: React.CSSProperties =
    align === 'left'
      ? { float: 'left', marginRight: '1rem', marginBottom: '0.5rem' }
      : align === 'right'
        ? { float: 'right', marginLeft: '1rem', marginBottom: '0.5rem' }
        : {};

  return (
    <NodeViewWrapper className={`my-3 flex ${wrapperJustify}`} style={floatStyle}>
      <div
        className={`group relative inline-block max-w-full ${
          selected ? 'ring-2 ring-blue-500 rounded-lg' : ''
        }`}
        style={{ width }}
      >
        <div className="relative overflow-hidden rounded-lg">
          <img
            ref={imgRef}
            src={src}
            alt={alt}
            style={{ width: '100%', height: 'auto', display: 'block', margin: 0 }}
            className="rounded-lg"
          />
          {isCropping && (
            <div
              className="pointer-events-none absolute border-2 border-dashed border-amber-400 bg-amber-400/10"
              style={{
                top: `${crop.topPct}%`,
                right: `${crop.rightPct}%`,
                bottom: `${crop.bottomPct}%`,
                left: `${crop.leftPct}%`,
              }}
            />
          )}
        </div>

        <button
          type="button"
          aria-label="Resize image"
          onMouseDown={handleResizeMouseDown}
          title="Drag to resize"
          className="absolute bottom-2 right-2 h-4 w-4 cursor-ew-resize rounded-full border-2 border-white bg-blue-600 opacity-0 shadow transition group-hover:opacity-100"
        />

        {(selected || isCropping) && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] shadow-sm dark:border-slate-700 dark:bg-slate-900">
            {(['25%', '50%', '75%', '100%'] as const).map((preset: string) => (
              <button
                key={preset}
                type="button"
                onClick={() => updateAttributes({ width: preset })}
                className={`rounded px-1.5 py-0.5 font-medium ${
                  width === preset
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                {preset}
              </button>
            ))}
            <div className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-slate-700" />
            <button
              type="button"
              aria-label="Align left"
              onClick={() => updateAttributes({ align: 'left' })}
              className="rounded p-1 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <AlignLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-label="Align center"
              onClick={() => updateAttributes({ align: 'center' })}
              className="rounded p-1 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <AlignCenter className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-label="Align right"
              onClick={() => updateAttributes({ align: 'right' })}
              className="rounded p-1 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <AlignRight className="h-3.5 w-3.5" />
            </button>
            <div className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-slate-700" />
            <button
              type="button"
              onClick={() => setIsCropping((v: boolean) => !v)}
              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-medium ${
                isCropping
                  ? 'bg-amber-500 text-white'
                  : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800'
              }`}
            >
              <Crop className="h-3 w-3" />
              Crop
            </button>
            <button
              type="button"
              aria-label="Rotate image 90 degrees"
              onClick={async (): Promise<void> => {
                const res = await transformDataUrlImage(src, 'rotate90');
                if (res.ok) updateAttributes({ src: res.value });
              }}
              className="rounded p-1 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <RotateCw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-label="Flip image horizontally"
              onClick={async (): Promise<void> => {
                const res = await transformDataUrlImage(src, 'flipH');
                if (res.ok) updateAttributes({ src: res.value });
              }}
              className="rounded p-1 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <FlipHorizontal className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-label="Delete image"
              onClick={deleteNode}
              className="rounded p-1 text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {isCropping && (
          <div className="mt-2 space-y-2 rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-xs dark:border-amber-900 dark:bg-slate-900">
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  ['topPct', 'Top %'],
                  ['rightPct', 'Right %'],
                  ['bottomPct', 'Bottom %'],
                  ['leftPct', 'Left %'],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="space-y-0.5">
                  <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                    {label}: {crop[key]}%
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={45}
                    value={crop[key]}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                      const val: number = Number(e.target.value);
                      setCrop((prev: CropPercentages) => ({ ...prev, [key]: val }));
                    }}
                    className="w-full"
                  />
                </label>
              ))}
            </div>
            {cropError && <div className="text-[11px] text-red-600">{cropError}</div>}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleApplyCrop()}
                className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-700"
              >
                <Check className="h-3 w-3" />
                Apply Crop
              </button>
              <button
                type="button"
                onClick={() => setIsCropping(false)}
                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <X className="h-3 w-3" />
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
    </NodeViewWrapper>
  );
};
