import { pickImages } from '../../services/heic';
import { TextTransform } from './TextTransform';
import React, { useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  FileArchive,
  FileCode2,
  FileImage,
  FileSpreadsheet,
  FileText,
  Grid,
  Loader2,
  Minimize2,
  Sliders,
  Sparkles,
  XCircle,
} from 'lucide-react';
import {
  batchTransformImagesToZip,
  csvToHtmlTable,
  csvToJson,
  csvToMarkdownTable,
  formatOrMinifyJson,
  generateAppIconPackZip,
  imagesToContactSheetPdf,
  jsonToCsv,
  mergeEpubs,
  splitPlainTextIntoChapters,
} from '../../engines/converterEngine';
import { buildDocxFromHtml, buildDocxFromText, parseDocxToHtml } from '../../engines/docxEngine';
import { buildEpubFromChapters, imagesToEpub, parseEpub } from '../../engines/epubEngine';
import {
  batchConvertImages,
  batchConvertImagesToZip,
  type TargetImageFormat,
  zipNamedFiles,
} from '../../engines/imageEngine';
import { htmlToMarkdown, markdownToHtml } from '../../engines/markdownEngine';
import { htmlToSimplePdf, imagesToPdf, type PdfImageInput } from '../../engines/pdfEngine';
import {
  compressPdf,
  formatPdfCompressionSummary,
  type PdfCompressionPreset,
} from '../../engines/pdfCompressionEngine';
import { extractTextFromPdf, pdfToPngImages } from '../../engines/pdfRenderEngine';
import { getFilemanApi } from '../../services/ipcClient';
import { type OpenFilePayload } from '../../shared/ipc';
import { createAppError, type Result } from '../../shared/result';
import {
  type ConversionJobEvent,
  type ConversionJobState,
  transitionConversionState,
} from '../../shared/stateMachines';

type ConversionCategory = 'all' | 'docs' | 'images' | 'data' | 'text';

type ConversionMode =
  | 'images-to-pdf'
  | 'images-to-epub'
  | 'images-contact-sheet'
  | 'batch-images'
  | 'compress-images'
  | 'batch-grayscale'
  | 'batch-strip-exif'
  | 'batch-watermark'
  | 'app-icon-pack'
  | 'pdf-to-zip-png'
  | 'compress-pdf'
  | 'pdf-to-docx'
  | 'pdf-to-epub'
  | 'pdf-to-txt'
  | 'epub-to-pdf'
  | 'epub-to-docx'
  | 'epub-to-md'
  | 'merge-epubs'
  | 'docx-to-pdf'
  | 'docx-to-epub'
  | 'docx-to-md'
  | 'md-to-pdf'
  | 'md-to-epub'
  | 'md-to-docx'
  | 'txt-to-epub'
  | 'csv-to-json'
  | 'json-to-csv'
  | 'csv-to-md'
  | 'csv-to-html'
  | 'json-pretty'
  | 'svg-to-png';

export const ConverterWorkspace: React.FC = () => {
  const [jobState, setJobState] = useState<ConversionJobState>({ status: 'idle' });
  const [category, setCategory] = useState<ConversionCategory>('all');
  const [bookTitle, setBookTitle] = useState<string>('Converted Collection');
  const [targetImgFormat, setTargetImgFormat] = useState<TargetImageFormat>('image/webp');
  const [maxWidthPx, setMaxWidthPx] = useState<number>(1600);
  const [imgQuality, setImgQuality] = useState<number>(0.85);
  const [pdfCompressionPreset, setPdfCompressionPreset] = useState<PdfCompressionPreset>('medium');
  const [compressionSummary, setCompressionSummary] = useState<string | null>(null);
  const [watermarkText, setWatermarkText] = useState<string>('');
  const [b64Input, setB64Input] = useState<string>('');
  const [b64Output, setB64Output] = useState<string>('');

  const dispatchJob = (event: ConversionJobEvent): void => {
    setJobState((prev: ConversionJobState) => {
      const next = transitionConversionState(prev, event);
      return next.ok ? next.value : prev;
    });
  };

  const completeWithSave = async (
    defaultName: string,
    ext: string,
    bytes: Uint8Array,
  ): Promise<void> => {
    const saved = await getFilemanApi().saveExternalFileDialog(
      defaultName,
      [{ name: ext.toUpperCase(), extensions: [ext] }],
      bytes,
    );
    if (saved.ok) {
      dispatchJob({
        type: 'COMPLETE',
        outputPath: saved.value,
        outputSizeBytes: bytes.byteLength,
      });
    } else {
      dispatchJob({ type: 'FAIL', error: saved.error });
    }
  };

  const runConversion = async (mode: ConversionMode): Promise<void> => {
    const api = getFilemanApi();
    dispatchJob({ type: 'VALIDATE', jobLabel: mode });

    if (
      mode === 'batch-images' ||
      mode === 'compress-images' ||
      mode === 'batch-grayscale' ||
      mode === 'batch-strip-exif' ||
      mode === 'batch-watermark'
    ) {
      setCompressionSummary(null);
      const picked = await pickImages(
        [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
        true,
        (done: number, total: number) => {
          dispatchJob({
            type: 'START_PROCESSING',
            progressPercent: Math.max(10, Math.round((done / Math.max(1, total)) * 45)),
          });
        },
      );
      if (!picked.ok || picked.value.length === 0) {
        dispatchJob({ type: 'FAIL', error: createAppError('INVALID_INPUT', 'No images selected.') });
        return;
      }
      dispatchJob({ type: 'START_PROCESSING', progressPercent: 50 });
      const files = picked.value.map((f: OpenFilePayload) => ({ name: f.name, bytes: f.bytes }));
      const onBatchProgress = (done: number, total: number): void => {
        dispatchJob({
          type: 'START_PROCESSING',
          progressPercent: 50 + Math.round((done / Math.max(1, total)) * 45),
        });
      };

      if (mode === 'compress-images') {
        const compressed = await batchConvertImages(
          files,
          {
            targetFormat: targetImgFormat === 'image/png' ? 'image/jpeg' : targetImgFormat,
            maxWidthPx,
            quality: Math.min(0.85, imgQuality),
          },
          onBatchProgress,
        );
        if (!compressed.ok) {
          dispatchJob({ type: 'FAIL', error: compressed.error });
          return;
        }
        setCompressionSummary(
          formatPdfCompressionSummary(compressed.value.beforeBytes, compressed.value.afterBytes),
        );
        if (compressed.value.files.length === 1 && compressed.value.files[0]) {
          const single = compressed.value.files[0];
          const ext: string = single.name.split('.').pop() ?? 'webp';
          const outName: string = single.name.replace(/\.[^.]+$/, `-compressed.${ext}`);
          await completeWithSave(outName, ext, single.bytes);
          return;
        }
        const zipped = await zipNamedFiles(compressed.value.files);
        if (!zipped.ok) {
          dispatchJob({ type: 'FAIL', error: zipped.error });
          return;
        }
        await completeWithSave(`${bookTitle || 'images'}-compressed.zip`, 'zip', zipped.value);
        return;
      }

      const zipped =
        mode === 'batch-images'
          ? await batchConvertImagesToZip(
              files,
              {
                targetFormat: targetImgFormat,
                maxWidthPx,
                quality: imgQuality,
              },
              onBatchProgress,
            )
          : await batchTransformImagesToZip(
              files,
              mode === 'batch-grayscale'
                ? 'grayscale'
                : mode === 'batch-strip-exif'
                  ? 'strip-exif'
                  : 'watermark',
              watermarkText,
              onBatchProgress,
            );
      if (!zipped.ok) {
        dispatchJob({ type: 'FAIL', error: zipped.error });
        return;
      }
      await completeWithSave(`${bookTitle || 'images'}-${mode}.zip`, 'zip', zipped.value);
      return;
    }

    if (mode === 'app-icon-pack' || mode === 'svg-to-png') {
      const exts = mode === 'svg-to-png' ? ['svg'] : ['png', 'jpg', 'jpeg', 'webp'];
      const picked = await pickImages([{ name: 'Image', extensions: exts }], false);
      if (!picked.ok || !picked.value[0]) {
        dispatchJob({ type: 'FAIL', error: createAppError('INVALID_INPUT', 'No image selected.') });
        return;
      }
      dispatchJob({ type: 'START_PROCESSING', progressPercent: 45 });
      const file = picked.value[0];
      if (mode === 'app-icon-pack') {
        const res = await generateAppIconPackZip(file.bytes);
        if (!res.ok) {
          dispatchJob({ type: 'FAIL', error: res.error });
          return;
        }
        await completeWithSave('app-icons.zip', 'zip', res.value);
      } else {
        const zipped = await batchConvertImagesToZip(
          [{ name: file.name, bytes: file.bytes }],
          { targetFormat: 'image/png', maxWidthPx, quality: 1 },
        );
        if (!zipped.ok) {
          dispatchJob({ type: 'FAIL', error: zipped.error });
          return;
        }
        await completeWithSave(`${file.name.replace(/\.svg$/i, '')}-png.zip`, 'zip', zipped.value);
      }
      return;
    }

    if (
      mode === 'images-to-pdf' ||
      mode === 'images-to-epub' ||
      mode === 'images-contact-sheet'
    ) {
      const picked = await pickImages(
        [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg'] }],
        true,
      );
      if (!picked.ok || picked.value.length === 0) {
        dispatchJob({ type: 'FAIL', error: createAppError('INVALID_INPUT', 'No images selected.') });
        return;
      }
      dispatchJob({ type: 'START_PROCESSING', progressPercent: 35 });
      const inputs: PdfImageInput[] = picked.value.map((f: OpenFilePayload) => ({
        name: f.name,
        mimeType: f.name.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg',
        bytes: f.bytes,
      }));
      const outRes: Result<Uint8Array> =
        mode === 'images-to-pdf'
          ? await imagesToPdf(inputs)
          : mode === 'images-contact-sheet'
            ? await imagesToContactSheetPdf(inputs, 3)
            : await imagesToEpub(bookTitle, 'filemanDAL', inputs);
      if (!outRes.ok) {
        dispatchJob({ type: 'FAIL', error: outRes.error });
        return;
      }
      const ext: string = mode === 'images-to-epub' ? 'epub' : 'pdf';
      await completeWithSave(`${bookTitle || 'images'}.${ext}`, ext, outRes.value);
      return;
    }

    if (mode === 'merge-epubs') {
      const picked = await api.openExternalFileDialog(
        [{ name: 'EPUB Books', extensions: ['epub'] }],
        true,
      );
      if (!picked.ok || picked.value.length < 2) {
        dispatchJob({
          type: 'FAIL',
          error: createAppError('INVALID_INPUT', 'Select at least 2 EPUB files.'),
        });
        return;
      }
      dispatchJob({ type: 'START_PROCESSING', progressPercent: 45 });
      const merged = await mergeEpubs(
        picked.value.map((f) => f.bytes),
        bookTitle || 'Merged Book',
        'filemanDAL',
      );
      if (!merged.ok) {
        dispatchJob({ type: 'FAIL', error: merged.error });
        return;
      }
      await completeWithSave(`${bookTitle || 'merged'}.epub`, 'epub', merged.value);
      return;
    }

    if (mode === 'epub-to-pdf' || mode === 'epub-to-docx' || mode === 'epub-to-md') {
      const picked = await api.openExternalFileDialog(
        [{ name: 'EPUB Book', extensions: ['epub'] }],
        false,
      );
      if (!picked.ok || !picked.value[0]) {
        dispatchJob({ type: 'FAIL', error: createAppError('INVALID_INPUT', 'No EPUB selected.') });
        return;
      }
      const file = picked.value[0];
      dispatchJob({ type: 'START_PROCESSING', progressPercent: 40 });
      const parsed = await parseEpub(file.bytes);
      if (!parsed.ok) {
        dispatchJob({ type: 'FAIL', error: parsed.error });
        return;
      }
      const combinedHtml: string = parsed.value.chapters
        .map((c) => `<h2>${c.title}</h2>${c.htmlContent}`)
        .join('');
      const baseTitle: string = file.name.replace(/\.epub$/i, '');

      if (mode === 'epub-to-md') {
        const mdBytes: Uint8Array = new TextEncoder().encode(htmlToMarkdown(combinedHtml));
        await completeWithSave(`${baseTitle}.md`, 'md', mdBytes);
      } else {
        const outRes =
          mode === 'epub-to-pdf'
            ? await htmlToSimplePdf(parsed.value.title, combinedHtml)
            : await buildDocxFromHtml(parsed.value.title, combinedHtml);
        if (!outRes.ok) {
          dispatchJob({ type: 'FAIL', error: outRes.error });
          return;
        }
        const ext: string = mode === 'epub-to-pdf' ? 'pdf' : 'docx';
        await completeWithSave(`${baseTitle}.${ext}`, ext, outRes.value);
      }
      return;
    }

    if (
      mode === 'pdf-to-docx' ||
      mode === 'pdf-to-epub' ||
      mode === 'pdf-to-txt' ||
      mode === 'pdf-to-zip-png' ||
      mode === 'compress-pdf'
    ) {
      setCompressionSummary(null);
      const picked = await api.openExternalFileDialog(
        [{ name: 'PDF File', extensions: ['pdf'] }],
        false,
      );
      if (!picked.ok || !picked.value[0]) {
        dispatchJob({ type: 'FAIL', error: createAppError('INVALID_INPUT', 'No PDF selected.') });
        return;
      }
      const file = picked.value[0];
      const baseTitle: string = file.name.replace(/\.pdf$/i, '');
      dispatchJob({ type: 'START_PROCESSING', progressPercent: 25 });

      if (mode === 'compress-pdf') {
        const compressed = await compressPdf(file.bytes, pdfCompressionPreset, (done, total) => {
          dispatchJob({
            type: 'START_PROCESSING',
            progressPercent: 25 + Math.round((done / Math.max(1, total)) * 70),
          });
        });
        if (!compressed.ok) {
          dispatchJob({ type: 'FAIL', error: compressed.error });
          return;
        }
        setCompressionSummary(
          formatPdfCompressionSummary(compressed.value.beforeBytes, compressed.value.afterBytes),
        );
        await completeWithSave(`${baseTitle}-compressed.pdf`, 'pdf', compressed.value.bytes);
        return;
      }

      if (mode === 'pdf-to-zip-png') {
        const imgs = await pdfToPngImages(file.bytes, 1.5);
        if (!imgs.ok) {
          dispatchJob({ type: 'FAIL', error: imgs.error });
          return;
        }
        const zipped = await zipNamedFiles(imgs.value);
        if (!zipped.ok) {
          dispatchJob({ type: 'FAIL', error: zipped.error });
          return;
        }
        await completeWithSave(`${baseTitle}-pages.zip`, 'zip', zipped.value);
        return;
      }

      const textRes = await extractTextFromPdf(file.bytes);
      if (!textRes.ok) {
        dispatchJob({ type: 'FAIL', error: textRes.error });
        return;
      }
      if (mode === 'pdf-to-txt') {
        const txtBytes = new TextEncoder().encode(textRes.value.join('\n\n'));
        await completeWithSave(`${baseTitle}.txt`, 'txt', txtBytes);
        return;
      }
      const outRes: Result<Uint8Array> =
        mode === 'pdf-to-docx'
          ? await buildDocxFromText(baseTitle, textRes.value)
          : await buildEpubFromChapters(
              baseTitle,
              'filemanDAL',
              textRes.value.map((txt: string, idx: number) => ({
                id: `p-${idx + 1}`,
                title: `Page ${idx + 1}`,
                htmlContent: `<p>${txt}</p>`,
              })),
            );
      if (!outRes.ok) {
        dispatchJob({ type: 'FAIL', error: outRes.error });
        return;
      }
      const ext: string = mode === 'pdf-to-docx' ? 'docx' : 'epub';
      await completeWithSave(`${baseTitle}.${ext}`, ext, outRes.value);
      return;
    }

    if (mode === 'docx-to-pdf' || mode === 'docx-to-epub' || mode === 'docx-to-md') {
      const picked = await api.openExternalFileDialog(
        [{ name: 'Word Document', extensions: ['docx'] }],
        false,
      );
      if (!picked.ok || !picked.value[0]) {
        dispatchJob({ type: 'FAIL', error: createAppError('INVALID_INPUT', 'No DOCX selected.') });
        return;
      }
      const file = picked.value[0];
      dispatchJob({ type: 'START_PROCESSING', progressPercent: 45 });
      const parsed = await parseDocxToHtml(file.bytes);
      if (!parsed.ok) {
        dispatchJob({ type: 'FAIL', error: parsed.error });
        return;
      }
      const baseTitle: string = file.name.replace(/\.docx$/i, '');
      if (mode === 'docx-to-md') {
        const mdBytes = new TextEncoder().encode(htmlToMarkdown(parsed.value.html));
        await completeWithSave(`${baseTitle}.md`, 'md', mdBytes);
        return;
      }
      const outRes =
        mode === 'docx-to-pdf'
          ? await htmlToSimplePdf(baseTitle, parsed.value.html)
          : await buildEpubFromChapters(baseTitle, 'filemanDAL', [
              { id: 'ch1', title: baseTitle, htmlContent: parsed.value.html },
            ]);
      if (!outRes.ok) {
        dispatchJob({ type: 'FAIL', error: outRes.error });
        return;
      }
      const ext: string = mode === 'docx-to-pdf' ? 'pdf' : 'epub';
      await completeWithSave(`${baseTitle}.${ext}`, ext, outRes.value);
      return;
    }

    if (mode === 'md-to-pdf' || mode === 'md-to-epub' || mode === 'md-to-docx' || mode === 'txt-to-epub') {
      const exts = mode === 'txt-to-epub' ? ['txt'] : ['md', 'txt'];
      const picked = await api.openExternalFileDialog([{ name: 'Text / Markdown', extensions: exts }], false);
      if (!picked.ok || !picked.value[0]) {
        dispatchJob({ type: 'FAIL', error: createAppError('INVALID_INPUT', 'No file selected.') });
        return;
      }
      const file = picked.value[0];
      dispatchJob({ type: 'START_PROCESSING', progressPercent: 45 });
      const text: string = new TextDecoder().decode(file.bytes);
      const baseTitle: string = file.name.replace(/\.(md|txt)$/i, '');

      if (mode === 'txt-to-epub') {
        const chapters = splitPlainTextIntoChapters(text);
        const epubRes = await buildEpubFromChapters(baseTitle, 'filemanDAL', chapters);
        if (!epubRes.ok) {
          dispatchJob({ type: 'FAIL', error: epubRes.error });
          return;
        }
        await completeWithSave(`${baseTitle}.epub`, 'epub', epubRes.value);
        return;
      }

      const html: string = markdownToHtml(text);
      const outRes =
        mode === 'md-to-pdf'
          ? await htmlToSimplePdf(baseTitle, html)
          : mode === 'md-to-docx'
            ? await buildDocxFromHtml(baseTitle, html)
            : await buildEpubFromChapters(baseTitle, 'filemanDAL', [
                { id: 'ch1', title: baseTitle, htmlContent: html },
              ]);
      if (!outRes.ok) {
        dispatchJob({ type: 'FAIL', error: outRes.error });
        return;
      }
      const ext: string = mode === 'md-to-pdf' ? 'pdf' : mode === 'md-to-docx' ? 'docx' : 'epub';
      await completeWithSave(`${baseTitle}.${ext}`, ext, outRes.value);
      return;
    }

    // Data conversions: CSV / JSON
    const isJsonInput: boolean = mode === 'json-to-csv' || mode === 'json-pretty';
    const picked = await api.openExternalFileDialog(
      [{ name: isJsonInput ? 'JSON' : 'CSV', extensions: [isJsonInput ? 'json' : 'csv'] }],
      false,
    );
    if (!picked.ok || !picked.value[0]) {
      dispatchJob({ type: 'FAIL', error: createAppError('INVALID_INPUT', 'No file selected.') });
      return;
    }
    const file = picked.value[0];
    dispatchJob({ type: 'START_PROCESSING', progressPercent: 50 });
    const text: string = new TextDecoder().decode(file.bytes);
    const baseTitle: string = file.name.replace(/\.(csv|json)$/i, '');

    let res: Result<string>;
    let outExt: string;
    if (mode === 'csv-to-json') {
      res = csvToJson(text);
      outExt = 'json';
    } else if (mode === 'json-to-csv') {
      res = jsonToCsv(text);
      outExt = 'csv';
    } else if (mode === 'csv-to-md') {
      res = csvToMarkdownTable(text);
      outExt = 'md';
    } else if (mode === 'csv-to-html') {
      res = csvToHtmlTable(baseTitle, text);
      outExt = 'html';
    } else {
      res = formatOrMinifyJson(text, 'pretty');
      outExt = 'json';
    }

    if (!res.ok) {
      dispatchJob({ type: 'FAIL', error: res.error });
      return;
    }
    await completeWithSave(`${baseTitle}.${outExt}`, outExt, new TextEncoder().encode(res.value));
  };

  const cards: ReadonlyArray<{
    readonly mode: ConversionMode;
    readonly cat: Exclude<ConversionCategory, 'all'>;
    readonly title: string;
    readonly desc: string;
    readonly icon: React.ReactNode;
  }> = [
    { mode: 'images-to-pdf', cat: 'images', title: 'Images → PDF', desc: 'Combine 30+ PNG/JPEG images into one PDF.', icon: <FileImage className="h-5 w-5 text-blue-600" /> },
    { mode: 'compress-pdf', cat: 'images', title: 'Compress PDF', desc: 'Upload a PDF and shrink its size (Light / Medium / Strong).', icon: <Minimize2 className="h-5 w-5 text-emerald-600" /> },
    { mode: 'compress-images', cat: 'images', title: 'Compress Images', desc: 'Shrink PNG, JPEG, WebP, or HEIC photos (single or batch ZIP).', icon: <Minimize2 className="h-5 w-5 text-teal-600" /> },
    { mode: 'images-to-epub', cat: 'images', title: 'Images → EPUB', desc: 'Bundle image batches into a local EPUB.', icon: <FileImage className="h-5 w-5 text-emerald-600" /> },
    { mode: 'images-contact-sheet', cat: 'images', title: 'Images → Contact Sheet PDF', desc: 'Arrange images into a 3-column photo grid PDF.', icon: <Grid className="h-5 w-5 text-indigo-600" /> },
    { mode: 'batch-images', cat: 'images', title: 'Batch Image Resize / WebP', desc: 'Resize & convert 30+ images to WebP/JPG/PNG ZIP.', icon: <Sliders className="h-5 w-5 text-sky-600" /> },
    { mode: 'batch-watermark', cat: 'images', title: 'Batch Image Watermark', desc: 'Stamp text watermark across 30+ images (ZIP).', icon: <Sparkles className="h-5 w-5 text-amber-600" /> },
    { mode: 'batch-grayscale', cat: 'images', title: 'Batch Image Grayscale', desc: 'Convert a batch of photos to grayscale (ZIP).', icon: <FileImage className="h-5 w-5 text-slate-600" /> },
    { mode: 'batch-strip-exif', cat: 'images', title: 'Strip Image EXIF Metadata', desc: 'Re-encode images cleanly to strip GPS/EXIF.', icon: <FileImage className="h-5 w-5 text-rose-600" /> },
    { mode: 'app-icon-pack', cat: 'images', title: 'App Icon Pack Generator', desc: 'Generate 16px–512px PNG icon bundle (ZIP).', icon: <Sparkles className="h-5 w-5 text-violet-600" /> },
    { mode: 'svg-to-png', cat: 'images', title: 'SVG → PNG (ZIP)', desc: 'Render vector SVG to crisp raster PNG.', icon: <FileImage className="h-5 w-5 text-teal-600" /> },
    { mode: 'pdf-to-zip-png', cat: 'images', title: 'PDF → All Pages PNG (ZIP)', desc: 'Export every PDF page into a PNG ZIP archive.', icon: <FileArchive className="h-5 w-5 text-blue-600" /> },
    { mode: 'pdf-to-docx', cat: 'docs', title: 'PDF → DOCX', desc: 'Extract PDF text into editable Word (.docx).', icon: <FileText className="h-5 w-5 text-violet-600" /> },
    { mode: 'pdf-to-epub', cat: 'docs', title: 'PDF → EPUB', desc: 'Convert text-based PDF into an EPUB ebook.', icon: <BookOpen className="h-5 w-5 text-teal-600" /> },
    { mode: 'pdf-to-txt', cat: 'docs', title: 'PDF → Plain Text (.txt)', desc: 'Extract raw text from any PDF.', icon: <FileText className="h-5 w-5 text-slate-600" /> },
    { mode: 'epub-to-pdf', cat: 'docs', title: 'EPUB → PDF', desc: 'Convert any EPUB book into a printable PDF.', icon: <BookOpen className="h-5 w-5 text-orange-600" /> },
    { mode: 'epub-to-docx', cat: 'docs', title: 'EPUB → DOCX', desc: 'Convert an EPUB book into an editable .docx.', icon: <BookOpen className="h-5 w-5 text-blue-600" /> },
    { mode: 'epub-to-md', cat: 'docs', title: 'EPUB → Markdown (.md)', desc: 'Extract EPUB chapters into clean Markdown.', icon: <FileCode2 className="h-5 w-5 text-emerald-600" /> },
    { mode: 'merge-epubs', cat: 'docs', title: 'Merge Multiple EPUBs', desc: 'Combine multiple EPUB volumes into one book.', icon: <BookOpen className="h-5 w-5 text-indigo-600" /> },
    { mode: 'docx-to-pdf', cat: 'docs', title: 'DOCX → PDF', desc: 'Convert .docx document into a clean PDF.', icon: <FileText className="h-5 w-5 text-rose-600" /> },
    { mode: 'docx-to-epub', cat: 'docs', title: 'DOCX → EPUB', desc: 'Turn a .docx manuscript into an EPUB ebook.', icon: <FileText className="h-5 w-5 text-amber-600" /> },
    { mode: 'docx-to-md', cat: 'docs', title: 'DOCX → Markdown (.md)', desc: 'Convert Word document to clean Markdown.', icon: <FileCode2 className="h-5 w-5 text-sky-600" /> },
    { mode: 'md-to-pdf', cat: 'docs', title: 'Markdown → PDF', desc: 'Render .md notes into a formatted PDF.', icon: <FileCode2 className="h-5 w-5 text-blue-600" /> },
    { mode: 'md-to-docx', cat: 'docs', title: 'Markdown → DOCX', desc: 'Convert .md notes into a Word document.', icon: <FileCode2 className="h-5 w-5 text-indigo-600" /> },
    { mode: 'md-to-epub', cat: 'docs', title: 'Markdown → EPUB', desc: 'Turn .md notes into an EPUB ebook.', icon: <FileCode2 className="h-5 w-5 text-emerald-600" /> },
    { mode: 'txt-to-epub', cat: 'docs', title: 'Plain Text → EPUB', desc: 'Auto-split .txt into chapters & build EPUB.', icon: <BookOpen className="h-5 w-5 text-amber-600" /> },
    { mode: 'csv-to-json', cat: 'data', title: 'CSV → JSON', desc: 'Convert CSV spreadsheet rows to JSON array.', icon: <FileSpreadsheet className="h-5 w-5 text-emerald-600" /> },
    { mode: 'json-to-csv', cat: 'data', title: 'JSON → CSV', desc: 'Flatten JSON array of objects to CSV.', icon: <FileSpreadsheet className="h-5 w-5 text-blue-600" /> },
    { mode: 'csv-to-md', cat: 'data', title: 'CSV → Markdown Table', desc: 'Format CSV into a Markdown table (.md).', icon: <FileCode2 className="h-5 w-5 text-violet-600" /> },
    { mode: 'csv-to-html', cat: 'data', title: 'CSV → HTML Table', desc: 'Export CSV as a styled standalone HTML table.', icon: <FileCode2 className="h-5 w-5 text-orange-600" /> },
    { mode: 'json-pretty', cat: 'data', title: 'Format / Prettify JSON', desc: 'Validate & pretty-print JSON offline.', icon: <FileCode2 className="h-5 w-5 text-sky-600" /> },
  ];

  const visibleCards = cards.filter((c) => category === 'all' || c.cat === category);

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            Local Format Converter & Image Studio
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {cards.length} 100% offline conversions for docs, ebooks, PDFs, images, and data.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              ['all', 'All'],
              ['docs', 'Docs & Ebooks'],
              ['images', 'Images & PDF'],
              ['data', 'CSV & JSON'],
              ['text', 'Text Transform'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setCategory(id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                category === id
                  ? 'bg-blue-600 text-white'
                  : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {category === 'text' ? <TextTransform /> : (
      <>
      <div className="flex flex-wrap items-center gap-4 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs dark:border-slate-800 dark:bg-slate-900">
        <label className="flex items-center gap-1.5 font-medium">
          Title
          <input
            type="text"
            value={bookTitle}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setBookTitle(e.target.value)}
            className="w-36 rounded border border-slate-200 px-2 py-1 dark:border-slate-700 dark:bg-slate-800"
          />
        </label>
        <label className="flex items-center gap-1.5">
          Format
          <select
            value={targetImgFormat}
            onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
              setTargetImgFormat(e.target.value as TargetImageFormat)
            }
            className="rounded border border-slate-200 px-2 py-1 dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="image/webp">WebP</option>
            <option value="image/jpeg">JPEG</option>
            <option value="image/png">PNG</option>
          </select>
        </label>
        <label className="flex items-center gap-1.5">
          Max Width
          <input
            type="number"
            min={100}
            max={8000}
            value={maxWidthPx}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
              setMaxWidthPx(Number(e.target.value) || 1600)
            }
            className="w-20 rounded border border-slate-200 px-2 py-1 dark:border-slate-700 dark:bg-slate-800"
          />
        </label>
        <label className="flex items-center gap-1.5">
          Quality ({Math.round(imgQuality * 100)}%)
          <input
            type="range"
            min={0.2}
            max={1}
            step={0.05}
            value={imgQuality}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
              setImgQuality(Number(e.target.value))
            }
          />
        </label>
        <label className="flex items-center gap-1.5">
          Watermark
          <input
            type="text"
            value={watermarkText}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setWatermarkText(e.target.value)}
            className="w-28 rounded border border-slate-200 px-2 py-1 dark:border-slate-700 dark:bg-slate-800"
          />
        </label>
        <label className="flex items-center gap-1.5">
          PDF Compress
          <select
            aria-label="PDF compression preset"
            value={pdfCompressionPreset}
            onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
              setPdfCompressionPreset(e.target.value as PdfCompressionPreset)
            }
            className="rounded border border-slate-200 px-2 py-1 dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="light">Light (High Quality)</option>
            <option value="medium">Medium (Balanced)</option>
            <option value="strong">Strong (Smallest)</option>
          </select>
        </label>
      </div>

      {jobState.status !== 'idle' && (
        <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2.5">
            {(jobState.status === 'validating' || jobState.status === 'processing') && (
              <>
                <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
                <span>Running {jobState.jobLabel}…</span>
              </>
            )}
            {jobState.status === 'completed' && (
              <>
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                <span>
                  Completed <strong>{jobState.jobLabel}</strong> → {jobState.outputPath}
                  {compressionSummary ? ` (${compressionSummary})` : ''}
                </span>
              </>
            )}
            {jobState.status === 'failed' && (
              <>
                <XCircle className="h-4 w-4 text-red-600" />
                <span className="text-red-600 dark:text-red-400">{jobState.error.message}</span>
              </>
            )}
          </div>
          <button
            type="button"
            onClick={() => dispatchJob({ type: 'RESET' })}
            className="text-xs font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
        {visibleCards.map((card) => (
          <button
            key={card.mode}
            type="button"
            onClick={() => void runConversion(card.mode)}
            className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 text-left transition hover:border-blue-500 hover:shadow-sm dark:border-slate-800 dark:bg-slate-900 dark:hover:border-sky-400"
          >
            <div className="space-y-1.5">
              <div className="inline-flex rounded-lg bg-slate-100 p-2 dark:bg-slate-800">
                {card.icon}
              </div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">{card.title}</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">{card.desc}</p>
            </div>
            <div className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 dark:text-sky-400">
              Select Files <ArrowRight className="h-3.5 w-3.5" />
            </div>
          </button>
        ))}
      </div>

      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Offline Base64 Encoder & Decoder
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Encode or decode UTF-8 text offline without leaving the workspace.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                try {
                  const bytes = new TextEncoder().encode(b64Input);
                  let bin = '';
                  bytes.forEach((b) => {
                    bin += String.fromCharCode(b);
                  });
                  setB64Output(btoa(bin));
                } catch {
                  setB64Output('Error encoding input');
                }
              }}
              className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
            >
              Encode → Base64
            </button>
            <button
              type="button"
              onClick={() => {
                try {
                  const bin = atob(b64Input.trim());
                  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
                  setB64Output(new TextDecoder().decode(bytes));
                } catch {
                  setB64Output('Invalid Base64 string');
                }
              }}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              Decode ← Base64
            </button>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <textarea
            rows={3}
            placeholder="Input text or Base64…"
            value={b64Input}
            onChange={(e) => setB64Input(e.target.value)}
            className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 font-mono text-xs text-slate-800 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
          <textarea
            rows={3}
            readOnly
            placeholder="Result…"
            value={b64Output}
            className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 font-mono text-xs text-slate-800 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
        </div>
      </section>
      </>
      )}
    </div>
  );
};
