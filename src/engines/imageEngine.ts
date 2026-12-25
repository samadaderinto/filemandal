import JSZip from 'jszip';
import { mapWithConcurrency } from '../shared/asyncPool';
import { createAppError, err, ok, type Result, toAppError } from '../shared/result';

export type TargetImageFormat = 'image/png' | 'image/jpeg' | 'image/webp';

export interface NamedBinaryFile {
  readonly name: string;
  readonly bytes: Uint8Array;
}

export interface BatchImageOptions {
  readonly targetFormat: TargetImageFormat;
  readonly maxWidthPx?: number;
  readonly quality: number;
}

export async function zipNamedFiles(
  files: ReadonlyArray<NamedBinaryFile>,
): Promise<Result<Uint8Array>> {
  if (files.length === 0) {
    return err(createAppError('INVALID_INPUT', 'No files provided to archive.'));
  }
  try {
    const zip: JSZip = new JSZip();
    for (const file of files) {
      zip.file(file.name, file.bytes);
    }
    const output: Uint8Array = await zip.generateAsync({ type: 'uint8array' });
    return ok(output);
  } catch (error: unknown) {
    return err(toAppError(error, 'CONVERSION_FAILED', 'Failed to create ZIP archive.'));
  }
}

function extensionForFormat(format: TargetImageFormat): string {
  if (format === 'image/png') return 'png';
  if (format === 'image/webp') return 'webp';
  return 'jpg';
}

export async function convertImageWithCanvas(
  file: NamedBinaryFile,
  options: BatchImageOptions,
): Promise<Result<NamedBinaryFile>> {
  try {
    const blob: Blob = new Blob([file.bytes.slice()]);
    const url: string = URL.createObjectURL(blob);

    const img: HTMLImageElement = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image: HTMLImageElement = new Image();
      image.onload = (): void => resolve(image);
      image.onerror = (): void => reject(new Error(`Failed to decode image "${file.name}".`));
      image.src = url;
    });

    URL.revokeObjectURL(url);

    let targetWidth: number = img.naturalWidth || img.width;
    let targetHeight: number = img.naturalHeight || img.height;

    if (options.maxWidthPx && options.maxWidthPx > 0 && targetWidth > options.maxWidthPx) {
      const ratio: number = options.maxWidthPx / targetWidth;
      targetWidth = Math.round(options.maxWidthPx);
      targetHeight = Math.max(1, Math.round(targetHeight * ratio));
    }

    const canvas: HTMLCanvasElement = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx: CanvasRenderingContext2D | null = canvas.getContext('2d');
    if (!ctx) {
      return err(createAppError('UNKNOWN_ERROR', 'Canvas 2D context is unavailable.'));
    }

    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
    const outBlob: Blob | null = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, options.targetFormat, Math.max(0.1, Math.min(1, options.quality))),
    );
    if (!outBlob) {
      return err(createAppError('CONVERSION_FAILED', `Failed to encode "${file.name}".`));
    }

    const buf: ArrayBuffer = await outBlob.arrayBuffer();
    const baseName: string = file.name.replace(/\.[^.]+$/, '');
    const ext: string = extensionForFormat(options.targetFormat);
    return ok({
      name: `${baseName}.${ext}`,
      bytes: new Uint8Array(buf),
    });
  } catch (error: unknown) {
    return err(toAppError(error, 'CONVERSION_FAILED', `Failed to process "${file.name}".`));
  }
}

export async function batchConvertImagesToZip(
  files: ReadonlyArray<NamedBinaryFile>,
  options: BatchImageOptions,
  onProgress?: (completed: number, total: number) => void,
): Promise<Result<Uint8Array>> {
  const res = await batchConvertImages(files, options, onProgress);
  if (!res.ok) return res;
  return zipNamedFiles(res.value.files);
}

export interface BatchImageResult {
  readonly files: ReadonlyArray<NamedBinaryFile>;
  readonly beforeBytes: number;
  readonly afterBytes: number;
}

export async function batchConvertImages(
  files: ReadonlyArray<NamedBinaryFile>,
  options: BatchImageOptions,
  onProgress?: (completed: number, total: number) => void,
): Promise<Result<BatchImageResult>> {
  if (files.length === 0) {
    return err(createAppError('INVALID_INPUT', 'Select at least one image to process.'));
  }

  const converted = await mapWithConcurrency(
    files,
    4,
    (file: NamedBinaryFile): Promise<Result<NamedBinaryFile>> => convertImageWithCanvas(file, options),
    onProgress,
  );
  if (!converted.ok) return converted;

  const beforeBytes: number = files.reduce((sum: number, f: NamedBinaryFile) => sum + f.bytes.byteLength, 0);
  const afterBytes: number = converted.value.reduce((sum: number, f: NamedBinaryFile) => sum + f.bytes.byteLength, 0);
  return ok({ files: converted.value, beforeBytes, afterBytes });
}

export interface CropPercentages {
  readonly topPct: number;
  readonly rightPct: number;
  readonly bottomPct: number;
  readonly leftPct: number;
}

export interface PixelCropRect {
  readonly sx: number;
  readonly sy: number;
  readonly sw: number;
  readonly sh: number;
}

export function calculateCropRect(
  naturalWidth: number,
  naturalHeight: number,
  crop: CropPercentages,
): Result<PixelCropRect> {
  if (naturalWidth <= 0 || naturalHeight <= 0) {
    return err(createAppError('INVALID_INPUT', 'Image dimensions must be positive.'));
  }
  if (
    crop.topPct < 0 ||
    crop.rightPct < 0 ||
    crop.bottomPct < 0 ||
    crop.leftPct < 0 ||
    crop.leftPct + crop.rightPct >= 95 ||
    crop.topPct + crop.bottomPct >= 95
  ) {
    return err(createAppError('INVALID_INPUT', 'Crop percentages leave too little image area.'));
  }

  const sx: number = Math.round((crop.leftPct / 100) * naturalWidth);
  const sy: number = Math.round((crop.topPct / 100) * naturalHeight);
  const sw: number = Math.max(
    1,
    Math.round(((100 - crop.leftPct - crop.rightPct) / 100) * naturalWidth),
  );
  const sh: number = Math.max(
    1,
    Math.round(((100 - crop.topPct - crop.bottomPct) / 100) * naturalHeight),
  );
  return ok({ sx, sy, sw, sh });
}

export async function cropDataUrlImage(
  dataUrl: string,
  crop: CropPercentages,
): Promise<Result<string>> {
  try {
    const img: HTMLImageElement = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image: HTMLImageElement = new Image();
      image.onload = (): void => resolve(image);
      image.onerror = (): void => reject(new Error('Failed to load image for cropping.'));
      image.src = dataUrl;
    });

    const natW: number = img.naturalWidth || img.width;
    const natH: number = img.naturalHeight || img.height;
    const rectRes = calculateCropRect(natW, natH, crop);
    if (!rectRes.ok) return rectRes;

    const { sx, sy, sw, sh } = rectRes.value;
    const canvas: HTMLCanvasElement = document.createElement('canvas');
    canvas.width = sw;
    canvas.height = sh;
    const ctx: CanvasRenderingContext2D | null = canvas.getContext('2d');
    if (!ctx) {
      return err(createAppError('UNKNOWN_ERROR', 'Canvas 2D context is unavailable.'));
    }
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
    return ok(canvas.toDataURL('image/png'));
  } catch (error: unknown) {
    return err(toAppError(error, 'CONVERSION_FAILED', 'Failed to crop image.'));
  }
}

export async function transformDataUrlImage(
  dataUrl: string,
  action: 'rotate90' | 'flipH' | 'flipV',
): Promise<Result<string>> {
  try {
    const img: HTMLImageElement = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image: HTMLImageElement = new Image();
      image.onload = (): void => resolve(image);
      image.onerror = (): void => reject(new Error('Failed to load image for transform.'));
      image.src = dataUrl;
    });

    const w: number = img.naturalWidth || img.width;
    const h: number = img.naturalHeight || img.height;
    const canvas: HTMLCanvasElement = document.createElement('canvas');
    canvas.width = action === 'rotate90' ? h : w;
    canvas.height = action === 'rotate90' ? w : h;

    const ctx: CanvasRenderingContext2D | null = canvas.getContext('2d');
    if (!ctx) {
      return err(createAppError('UNKNOWN_ERROR', 'Canvas 2D context is unavailable.'));
    }

    ctx.save();
    if (action === 'rotate90') {
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate(Math.PI / 2);
      ctx.drawImage(img, -w / 2, -h / 2);
    } else if (action === 'flipH') {
      ctx.translate(w, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(img, 0, 0);
    } else {
      ctx.translate(0, h);
      ctx.scale(1, -1);
      ctx.drawImage(img, 0, 0);
    }
    ctx.restore();
    return ok(canvas.toDataURL('image/png'));
  } catch (error: unknown) {
    return err(toAppError(error, 'CONVERSION_FAILED', 'Failed to transform image.'));
  }
}
