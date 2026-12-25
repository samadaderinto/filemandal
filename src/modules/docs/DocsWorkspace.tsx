import { pickImages } from '../../services/heic';
import { normalizeNumberedPaste, toggleNumberedParagraphs } from './numberedParagraphs';
import { useWorkspaceUndo } from '../../hooks/useWorkspaceUndo';
import { useWorkspaceActivity } from '../../components/WorkspaceActivity';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Color from '@tiptap/extension-color';
import Highlight from '@tiptap/extension-highlight';
import Table from '@tiptap/extension-table';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import TableRow from '@tiptap/extension-table-row';
import TextAlign from '@tiptap/extension-text-align';
import TextStyle from '@tiptap/extension-text-style';
import Underline from '@tiptap/extension-underline';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  BookMarked,
  Check,
  CheckSquare,
  Code,
  Eraser,
  FileCode2,
  FileDown,
  FilePlus,
  FileUp,
  Film,
  Highlighter,
  History,
  ImagePlus,
  Info,
  Italic,
  LayoutTemplate,
  Link2,
  List,
  ListOrdered,
  ListTree,
  Maximize2,
  MessageSquare,
  Minus,
  PaintRoller,
  Presentation,
  Printer,
  Quote,
  Redo2,
  Search,
  SeparatorHorizontal,
  Star,
  Strikethrough,
  Table as TableIcon,
  Trash2,
  Underline as UnderlineIcon,
  Undo2,
} from 'lucide-react';
import { resolveDocTypography } from '../../engines/docTypography';
import { usePinchZoom } from '../../hooks/usePinchZoom';
import { FontPicker, WORKSPACE_FONTS } from '../../components/FontPicker';
import { SaveIndicator } from '../../components/SaveIndicator';
import { buildDocxFromHtml, parseDocxToHtml } from '../../engines/docxEngine';
import { legacyDocBytesToPlainHtml } from '../../engines/legacyOfficeEngine';
import { buildEpubFromChapters } from '../../engines/epubEngine';
import {
  DOC_TEMPLATES,
  type DocOutlineHeading,
  type DocTemplate,
  extractHeadingsFromHtml,
  htmlToMarkdown,
  markdownToHtml,
} from '../../engines/markdownEngine';
import { htmlToSimplePdf } from '../../engines/pdfEngine';
import { useAutoSave } from '../../hooks/useAutoSave';
import { getFilemanApi } from '../../services/ipcClient';
import { type OpenFilePayload } from '../../shared/ipc';
import {
  type DocComment,
  type DocDocument,
  type DocSnapshot,
  type EmbeddedMediaItem,
} from '../../shared/models';
import { type AppError, type Result } from '../../shared/result';
import { insertPageBreak, layoutPageBreaks, PageBreak } from './PageBreakExtension';
import { ResizableImage } from './ResizableImageExtension';

export interface DocsWorkspaceProps {
  readonly initialFilePath?: string | null;
  readonly initialExternalFile?: import('../../shared/ipc').OpenFilePayload | null;
}

const DOC_FONT_CHOICES: readonly string[] = WORKSPACE_FONTS.map(
  (font: (typeof WORKSPACE_FONTS)[number]): string => font.value,
);

function createEmptyDoc(): DocDocument {
  return {
    id: `doc-${crypto.randomUUID()}`,
    title: 'Untitled Document',
    htmlContent: '<p></p>',
    embeddedMedia: [],
    snapshots: [],
    comments: [],
    starred: false,
    updatedAt: Date.now(),
  };
}

function toDocFileName(doc: DocDocument): string {
  const slug: string = doc.title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `${slug || 'untitled'}-${doc.id}.fmdoc.json`;
}

export const DocsWorkspace: React.FC<DocsWorkspaceProps> = ({
  initialFilePath = null,
  initialExternalFile = null,
}) => {
  const workspaceActive: boolean = useWorkspaceActivity();
  const [doc, setDoc] = useState<DocDocument>(createEmptyDoc);
  const [filePath, setFilePath] = useState<string>(() =>
    initialFilePath ?? toDocFileName(doc),
  );
  const [showOutline, setShowOutline] = useState<boolean>(
    () => (typeof window !== 'undefined' ? window.innerWidth >= 768 : true),
  );
  const [showFindBar, setShowFindBar] = useState<boolean>(false);
  const [showTemplates, setShowTemplates] = useState<boolean>(false);
  const [showSnapshots, setShowSnapshots] = useState<boolean>(false);
  const [showComments, setShowComments] = useState<boolean>(false);
  const [showLinkBar, setShowLinkBar] = useState<boolean>(false);
  const [linkUrl, setLinkUrl] = useState<string>('https://');
  const [linkLabel, setLinkLabel] = useState<string>('');
  const [commentInput, setCommentInput] = useState<string>('');
  const [findText, setFindText] = useState<string>('');
  const [replaceText, setReplaceText] = useState<string>('');
  const [zoomPct, setZoomPct] = useState<number>(100);
  const docsScrollRef = useRef<HTMLDivElement | null>(null);
  usePinchZoom({
    containerRef: docsScrollRef,
    enabled: true,
    currentZoom: zoomPct / 100,
    minZoom: 0.5,
    maxZoom: 2.0,
    onZoom: (nextZoom: number): void => {
      setZoomPct(Math.round(nextZoom * 100));
    },
  });
  const [spellCheck, setSpellCheck] = useState<boolean>(true);
  const { fontFamily: docFontFamily, fontSizePx: docFontSizePx } = resolveDocTypography(doc.typography, DOC_FONT_CHOICES);
  const [docLineHeight, setDocLineHeight] = useState<string>('1.65');
  const [textColor, setTextColor] = useState<string>('#0F172A');
  const [layoutMode, setLayoutMode] = useState<'pages' | 'pageless'>(
    () => (typeof window !== 'undefined' && window.innerWidth < 768 ? 'pageless' : 'pages'),
  );
  const [pageSize, setPageSize] = useState<'a4' | 'letter'>('a4');
  const [pageMargins, setPageMargins] = useState<'normal' | 'narrow' | 'wide'>('normal');
  const [headerText, setHeaderText] = useState<string>('');
  const [footerText, setFooterText] = useState<string>('');
  const [watermarkText, setWatermarkText] = useState<string>('');
  const [wordGoal, setWordGoal] = useState<number>(0);
  const pageHeight: number = pageSize === 'a4' ? 1123 : 1056;
  const pageGap: number = 24;
  const pageVerticalMargin: number = pageMargins === 'narrow' ? 44 : pageMargins === 'wide' ? 56 : 52;
  const pageHorizontalMargin: number = pageMargins === 'narrow' ? 32 : pageMargins === 'wide' ? 84 : 60;
  const [pageCount, setPageCount] = useState<number>(1);
  const [columnCount, setColumnCount] = useState<1 | 2 | 3>(1);
  const [focusMode, setFocusMode] = useState<boolean>(false);
  const [copiedFormat, setCopiedFormat] = useState<{
    readonly bold: boolean;
    readonly italic: boolean;
    readonly underline: boolean;
  } | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const handleSave = useCallback(
    async (value: DocDocument): Promise<Result<string, AppError>> => {
      const payload: string = JSON.stringify({ ...value, updatedAt: Date.now() }, null, 2);
      const targetName: string = filePath || toDocFileName(value);
      return getFilemanApi().writeWorkspaceTextFile(targetName, payload);
    },
    [filePath],
  );

  const { saveState, markDirty, flushNow } = useAutoSave<DocDocument>({
    data: doc,
    enabled: true,
    onSave: handleSave,
  });

  const updateDocTypography = (fontFamily: string, fontSizePx: number): void => {
    setDoc((previous: DocDocument): DocDocument => ({
      ...previous,
      typography: resolveDocTypography({ fontFamily, fontSizePx }, DOC_FONT_CHOICES),
    }));
    markDirty();
  };

  const blobUrlsRef = useRef<string[]>([]);

  useEffect(() => {
    return (): void => {
      blobUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
      blobUrlsRef.current = [];
    };
  }, []);

  const editor = useEditor({
    extensions: [
      StarterKit,
      PageBreak,
      Underline,
      TextStyle,
      Color,
      Highlight,
      ResizableImage,
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      Table.configure({ resizable: false }),
      TableRow,
      TableHeader,
      TableCell,
    ],
    editorProps: { transformPasted: normalizeNumberedPaste, attributes: { 'data-fileman-editor': 'docs' } },
    content: doc.htmlContent,
    onUpdate: ({ editor: instance }): void => {
      const html: string = instance.getHTML();
      setDoc((prev: DocDocument) => ({ ...prev, htmlContent: html, updatedAt: Date.now() }));
      markDirty();
    },
  });
  useWorkspaceUndo(
    (): void => { editor?.commands.undo(); },
    (): void => { editor?.commands.redo(); },
  );


  useEffect(() => {
    if (!initialFilePath) return;
    void (async (): Promise<void> => {
      const res: Result<string> = await getFilemanApi().readWorkspaceTextFile(initialFilePath);
      if (res.ok) {
        try {
          const parsed: unknown = JSON.parse(res.value);
          if (typeof parsed === 'object' && parsed !== null && 'htmlContent' in parsed) {
            const loaded = parsed as DocDocument;
            setDoc(loaded);
            setFilePath(initialFilePath);
            editor?.commands.setContent(loaded.htmlContent);
          }
        } catch {
          setStatusNotice('Could not parse saved document file.');
        }
      }
    })();
  }, [initialFilePath, editor]);

  useEffect(() => {
    if (!initialExternalFile || !editor) return;
    void (async (): Promise<void> => {
      const lower: string = initialExternalFile.name.toLowerCase();
      if (lower.endsWith('.docx')) {
        const parsed = await parseDocxToHtml(initialExternalFile.bytes);
        if (!parsed.ok) {
          setStatusNotice(parsed.error.message);
          return;
        }
        const baseTitle: string = initialExternalFile.name.replace(/\.docx$/i, '');
        const nextDoc: DocDocument = {
          ...doc,
          title: baseTitle,
          htmlContent: parsed.value.html,
          updatedAt: Date.now(),
        };
        setDoc(nextDoc);
        setFilePath(toDocFileName(nextDoc));
        editor.commands.setContent(parsed.value.html);
        markDirty();
        setStatusNotice(`Opened "${initialExternalFile.name}" in Docs.`);
      } else if (lower.endsWith('.doc') || lower.endsWith('.rtf')) {
        const ext = lower.endsWith('.doc') ? 'doc' : 'rtf';
        const conv = await getFilemanApi().convertLegacyDocToHtml(initialExternalFile.bytes, ext);
        const html: string = conv.ok ? conv.value : legacyDocBytesToPlainHtml(initialExternalFile.bytes);
        const baseTitle: string = initialExternalFile.name.replace(/\.(doc|rtf)$/i, '');
        const nextDoc: DocDocument = {
          ...doc,
          title: baseTitle,
          htmlContent: html,
          updatedAt: Date.now(),
        };
        setDoc(nextDoc);
        setFilePath(toDocFileName(nextDoc));
        editor.commands.setContent(html);
        markDirty();
        setStatusNotice(`Opened "${initialExternalFile.name}" in Docs.`);
      } else {
        const text: string = new TextDecoder().decode(initialExternalFile.bytes);
        const html: string = markdownToHtml(text);
        const baseTitle: string = initialExternalFile.name.replace(/\.(md|txt|rtf)$/i, '');
        const nextDoc: DocDocument = {
          ...doc,
          title: baseTitle,
          htmlContent: html,
          updatedAt: Date.now(),
        };
        setDoc(nextDoc);
        setFilePath(toDocFileName(nextDoc));
        editor.commands.setContent(html);
        markDirty();
        setStatusNotice(`Opened "${initialExternalFile.name}" in Docs.`);
      }
    })();
  }, [initialExternalFile, editor]);

  const handleNewDoc = async (): Promise<void> => {
    if (!await flushNow()) {
      setStatusNotice('Your current document could not be saved. Resolve the save error before creating a new one.');
      return;
    }
    const fresh: DocDocument = createEmptyDoc();
    setDoc(fresh);
    setFilePath(toDocFileName(fresh));
    editor?.commands.setContent(fresh.htmlContent);
    setStatusNotice('Created new local document.');
  };

  const handleApplyTemplate = (template: DocTemplate): void => {
    setDoc((prev: DocDocument) => ({
      ...prev,
      title: template.title,
      htmlContent: template.htmlContent,
      updatedAt: Date.now(),
    }));
    editor?.commands.setContent(template.htmlContent);
    setShowTemplates(false);
    markDirty();
    setStatusNotice(`Applied "${template.name}" template.`);
  };

  const handleCreateSnapshot = (): void => {
    const snap: DocSnapshot = {
      id: `snap-${Date.now()}`,
      savedAt: Date.now(),
      label: `Snapshot ${new Date().toLocaleTimeString()}`,
      htmlContent: doc.htmlContent,
    };
    setDoc((prev: DocDocument) => ({
      ...prev,
      snapshots: [snap, ...(prev.snapshots ?? [])].slice(0, 15),
      updatedAt: Date.now(),
    }));
    markDirty();
    setStatusNotice('Saved local version snapshot.');
  };

  const handleRestoreSnapshot = (snap: DocSnapshot): void => {
    setDoc((prev: DocDocument) => ({
      ...prev,
      htmlContent: snap.htmlContent,
      updatedAt: Date.now(),
    }));
    editor?.commands.setContent(snap.htmlContent);
    markDirty();
    setStatusNotice(`Restored "${snap.label}".`);
  };

  const handleAddComment = (): void => {
    if (commentInput.trim().length === 0) return;
    const nextComment: DocComment = {
      id: `cmt-${Date.now()}`,
      author: 'You',
      text: commentInput.trim(),
      createdAt: Date.now(),
      resolved: false,
    };
    setDoc((prev: DocDocument) => ({
      ...prev,
      comments: [nextComment, ...(prev.comments ?? [])],
      updatedAt: Date.now(),
    }));
    setCommentInput('');
    markDirty();
  };

  const handleInsertLink = (): void => {
    if (!linkUrl.trim()) return;
    const safeUrl: string = linkUrl.trim();
    const label: string = linkLabel.trim() || safeUrl;
    editor
      ?.chain()
      .focus()
      .insertContent(`<a href="${safeUrl}" target="_blank" rel="noreferrer">${label}</a> `)
      .run();
    setShowLinkBar(false);
    setLinkLabel('');
    markDirty();
  };

  const handleReplaceAll = (): void => {
    if (findText.length === 0) return;
    const escaped: string = findText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const updatedHtml: string = doc.htmlContent.replace(new RegExp(escaped, 'g'), replaceText);
    setDoc((prev: DocDocument) => ({ ...prev, htmlContent: updatedHtml, updatedAt: Date.now() }));
    editor?.commands.setContent(updatedHtml);
    markDirty();
    setStatusNotice(`Replaced occurrences of "${findText}".`);
  };

  const handleInsertImage = async (): Promise<void> => {
    const res: Result<ReadonlyArray<OpenFilePayload>> = await pickImages(
      [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
      false,
    );
    if (!res.ok || res.value.length === 0) return;
    const file = res.value[0];
    if (!file) return;
    const blob: Blob = new Blob([file.bytes.slice()]);
    const reader: FileReader = new FileReader();
    reader.onload = (): void => {
      if (typeof reader.result === 'string') {
        editor?.chain().focus().setImage({ src: reader.result, alt: file.name }).run();
        markDirty();
      }
    };
    reader.readAsDataURL(blob);
  };

  const handleAttachMedia = async (kind: 'video' | 'slides'): Promise<void> => {
    const filters =
      kind === 'video'
        ? [{ name: 'Videos', extensions: ['mp4', 'webm', 'mov'] }]
        : [{ name: 'Slide Decks', extensions: ['fmslide.json', 'json'] }];

    const res: Result<ReadonlyArray<OpenFilePayload>> = await getFilemanApi().openExternalFileDialog(
      filters,
      false,
    );
    if (!res.ok || res.value.length === 0) return;
    const file = res.value[0];
    if (!file) return;

    const blobUrl: string =
      kind === 'video' ? URL.createObjectURL(new Blob([file.bytes.slice()])) : file.path;
    if (kind === 'video') {
      blobUrlsRef.current.push(blobUrl);
    }

    const item: EmbeddedMediaItem = {
      id: `media-${Date.now()}`,
      kind,
      title: file.name,
      sourcePath: blobUrl,
    };

    setDoc((prev: DocDocument) => ({
      ...prev,
      embeddedMedia: [...prev.embeddedMedia, item],
      updatedAt: Date.now(),
    }));
    markDirty();
  };

  const handleImportFile = async (): Promise<void> => {
    const res = await getFilemanApi().openExternalFileDialog(
      [{ name: 'Word, RTF, or Markdown', extensions: ['docx', 'doc', 'rtf', 'md', 'txt'] }],
      false,
    );
    if (!res.ok || res.value.length === 0) return;
    const file = res.value[0];
    if (!file) return;

    const lower: string = file.name.toLowerCase();
    if (lower.endsWith('.docx')) {
      const parsed = await parseDocxToHtml(file.bytes);
      if (!parsed.ok) {
        setStatusNotice(parsed.error.message);
        return;
      }
      const baseTitle: string = file.name.replace(/\.docx$/i, '');
      const nextDoc: DocDocument = {
        ...doc,
        title: baseTitle,
        htmlContent: parsed.value.html,
        updatedAt: Date.now(),
      };
      setDoc(nextDoc);
      setFilePath(toDocFileName(nextDoc));
      editor?.commands.setContent(parsed.value.html);
      markDirty();
      setStatusNotice(`Imported "${file.name}" into Docs.`);
    } else if (lower.endsWith('.doc') || lower.endsWith('.rtf')) {
      const ext = lower.endsWith('.doc') ? 'doc' : 'rtf';
      const conv = await getFilemanApi().convertLegacyDocToHtml(file.bytes, ext);
      const html: string = conv.ok ? conv.value : legacyDocBytesToPlainHtml(file.bytes);
      const baseTitle: string = file.name.replace(/\.(doc|rtf)$/i, '');
      const nextDoc: DocDocument = {
        ...doc,
        title: baseTitle,
        htmlContent: html,
        updatedAt: Date.now(),
      };
      setDoc(nextDoc);
      setFilePath(toDocFileName(nextDoc));
      editor?.commands.setContent(html);
      markDirty();
      setStatusNotice(`Imported "${file.name}" into Docs.`);
    } else {
      const text: string = new TextDecoder().decode(file.bytes);
      const html: string = markdownToHtml(text);
      const baseTitle: string = file.name.replace(/\.(md|txt)$/i, '');
      const nextDoc: DocDocument = {
        ...doc,
        title: baseTitle,
        htmlContent: html,
        updatedAt: Date.now(),
      };
      setDoc(nextDoc);
      setFilePath(toDocFileName(nextDoc));
      editor?.commands.setContent(html);
      markDirty();
      setStatusNotice(`Imported "${file.name}" as rich document.`);
    }
  };

  const handleExport = async (format: 'docx' | 'pdf' | 'epub' | 'md' | 'html'): Promise<void> => {
    const api = getFilemanApi();
    let bytes: Uint8Array;

    if (format === 'md') {
      bytes = new TextEncoder().encode(htmlToMarkdown(doc.htmlContent));
    } else if (format === 'html') {
      const fullHtml: string = `<!doctype html><html><head><meta charset="utf-8"><title>${doc.title}</title><style>body{font-family:${docFontFamily};font-size:${docFontSizePx}px;}</style></head><body>${doc.htmlContent}</body></html>`;
      bytes = new TextEncoder().encode(fullHtml);
    } else {
      let result: Result<Uint8Array>;
      if (format === 'docx') {
        result = await buildDocxFromHtml(doc.title, doc.htmlContent);
      } else if (format === 'pdf') {
        const printableHtml: string = `<!doctype html><html><head><meta charset="utf-8"><style>body{font-family:${docFontFamily};font-size:${docFontSizePx}px;line-height:${docLineHeight};color:#0f172a;margin:0;padding:0;}h1{font-size:1.85em;margin:0.6em 0;}h2{font-size:1.35em;margin:0.5em 0;}table{border-collapse:collapse;width:100%;margin:1em 0;}th,td{border:1px solid #cbd5e1;padding:6px 10px;text-align:left;}img{max-width:100%;}hr[data-page-break="true"]{break-after:page;page-break-after:always;border:0;height:0;margin:0;}</style></head><body>${
          headerText ? `<div style="text-align:right;font-size:11px;color:#64748b;margin-bottom:16px;">${headerText}</div>` : ''
        }${doc.htmlContent}${
          footerText ? `<div style="text-align:center;font-size:11px;color:#64748b;margin-top:24px;">${footerText}</div>` : ''
        }</body></html>`;
        result = await api.exportHtmlToPdf(
          printableHtml,
          pageSize === 'a4' ? 'A4' : 'Letter',
        );
        if (!result.ok) {
          result = await htmlToSimplePdf(doc.title, doc.htmlContent);
        }
      } else {
        result = await buildEpubFromChapters(doc.title, 'filemanDAL User', [
          { id: 'ch1', title: doc.title, htmlContent: doc.htmlContent },
        ]);
      }
      if (!result.ok) {
        setStatusNotice(result.error.message);
        return;
      }
      bytes = result.value;
    }

    const saved = await api.saveExternalFileDialog(
      `${doc.title || 'document'}.${format}`,
      [{ name: format.toUpperCase(), extensions: [format] }],
      bytes,
    );
    setStatusNotice(saved.ok ? `Exported to ${saved.value}` : saved.error.message);
  };

  const { wordCount, charCount, readingMinutes } = useMemo(() => {
    const plain: string = doc.htmlContent.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const words: number = plain.length === 0 ? 0 : plain.split(' ').length;
    return {
      wordCount: words,
      charCount: plain.length,
      readingMinutes: Math.max(1, Math.ceil(words / 200)),
    };
  }, [doc.htmlContent]);

  useLayoutEffect((): (() => void) | undefined => {
    const root: HTMLElement | undefined = editor?.view.dom;
    if (!root) return undefined;
    const updatePages = (): void => {
      if (!editor || editor.isDestroyed) return;
      const count: number = layoutPageBreaks(editor.view, layoutMode === 'pages' ? {
        stride: pageHeight + pageGap,
        contentHeight: pageHeight - 2 * pageVerticalMargin,
      } : null);
      setPageCount(count);
    };
    updatePages();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer: ResizeObserver = new ResizeObserver(updatePages);
    observer.observe(root);
    return (): void => observer.disconnect();
  }, [editor, doc.htmlContent, docFontSizePx, docLineHeight, docFontFamily, layoutMode, pageHeight, pageVerticalMargin, pageHorizontalMargin, zoomPct]);

  useEffect(() => {
    if (!workspaceActive) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setShowFindBar(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return (): void => window.removeEventListener('keydown', onKeyDown);
  }, [workspaceActive]);

  const outlineHeadings: ReadonlyArray<DocOutlineHeading> = useMemo(
    () => extractHeadingsFromHtml(doc.htmlContent),
    [doc.htmlContent],
  );

  return (
    <div className="flex h-full flex-col">
      <header className="flex flex-col gap-2 border-b border-slate-200 bg-white px-3 py-2 md:flex-row md:flex-wrap md:items-center md:justify-between md:gap-3 md:px-6 md:py-2.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            aria-label="Document Title"
            value={doc.title}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
              setDoc((prev: DocDocument) => ({ ...prev, title: e.target.value, updatedAt: Date.now() }));
              markDirty();
            }}
            className="rounded-lg border border-transparent bg-transparent px-2 py-1 text-lg font-semibold text-slate-900 focus:border-blue-500 focus:outline-none dark:text-white"
          />
          <button
            type="button"
            aria-label="Star document"
            onClick={() => {
              setDoc((prev: DocDocument) => ({ ...prev, starred: !prev.starred }));
              markDirty();
            }}
            className={`rounded-md p-1 ${
              doc.starred ? 'text-amber-500' : 'text-slate-400 hover:text-slate-600'
            }`}
          >
            <Star className="h-4 w-4" fill={doc.starred ? 'currentColor' : 'none'} />
          </button>
          <SaveIndicator state={saveState} />
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {pageCount} {pageCount === 1 ? 'page' : 'pages'} · {wordCount} words · {charCount} chars · ~{readingMinutes} min read
          </span>
          <label className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
            <span>Goal:</span>
            <input
              type="number"
              min={0}
              step={100}
              placeholder="0"
              value={wordGoal || ''}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                setWordGoal(Math.max(0, Number(e.target.value) || 0))
              }
              className="w-14 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />
            {wordGoal > 0 && (
              <span className="font-semibold text-blue-600 dark:text-sky-400">
                {Math.min(100, Math.round((wordCount / wordGoal) * 100))}%
              </span>
            )}
          </label>
        </div>

        <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 md:flex-wrap md:overflow-visible md:pb-0">
          <button
            type="button"
            onClick={handleNewDoc}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <FilePlus className="h-3.5 w-3.5" />
            New
          </button>
          <button
            type="button"
            onClick={() => setShowTemplates((v: boolean) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <LayoutTemplate className="h-3.5 w-3.5" />
            Templates
          </button>
          <button
            type="button"
            onClick={() => void handleImportFile()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <FileUp className="h-3.5 w-3.5" />
            Import
          </button>
          <button
            type="button"
            onClick={async (): Promise<void> => {
              const htmlOut: string = `<!doctype html><html><head><meta charset="utf-8"><title>${doc.title}</title></head><body style="max-width:760px;margin:40px auto;font-family:${docFontFamily};line-height:${docLineHeight};">${doc.htmlContent}</body></html>`;
              const saved = await getFilemanApi().saveExternalFileDialog(
                `${doc.title || 'document'}.html`,
                [{ name: 'HTML', extensions: ['html'] }],
                new TextEncoder().encode(htmlOut),
              );
              setStatusNotice(saved.ok ? `Exported HTML to ${saved.value}` : saved.error.message);
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            .html
          </button>
          <button
            type="button"
            onClick={() => setShowFindBar((v: boolean) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Search className="h-3.5 w-3.5" />
            Find
          </button>
          <button
            type="button"
            onClick={() => setShowComments((v: boolean) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <MessageSquare className="h-3.5 w-3.5" />
            Comments ({(doc.comments ?? []).length})
          </button>
          <button
            type="button"
            onClick={() => setShowSnapshots((v: boolean) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <History className="h-3.5 w-3.5" />
            History
          </button>
          <button
            type="button"
            onClick={() => void handleExport('docx')}
            className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
          >
            <FileDown className="h-3.5 w-3.5" />
            DOCX
          </button>
          <button
            type="button"
            onClick={() => void handleExport('pdf')}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-700 dark:bg-slate-700 dark:hover:bg-slate-600"
          >
            <FileDown className="h-3.5 w-3.5" />
            PDF
          </button>
          <button
            type="button"
            onClick={() => void handleExport('md')}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <FileCode2 className="h-3.5 w-3.5" />
            MD
          </button>
          <button
            type="button"
            onClick={() => void handleExport('epub')}
            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
          >
            <BookMarked className="h-3.5 w-3.5" />
            EPUB
          </button>
          <button
            type="button"
            onClick={async (): Promise<void> => {
              const htmlDoc = `<!doctype html><html><head><meta charset="utf-8"><title>${doc.title}</title><style>body{font-family:${docFontFamily};max-width:780px;margin:40px auto;padding:0 20px;line-height:1.6;}</style></head><body><h1>${doc.title}</h1>${doc.htmlContent}</body></html>`;
              const saved = await getFilemanApi().saveExternalFileDialog(
                `${doc.title || 'document'}.html`,
                [{ name: 'HTML', extensions: ['html'] }],
                new TextEncoder().encode(htmlDoc),
              );
              setStatusNotice(saved.ok ? `Exported HTML to ${saved.value}` : saved.error.message);
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            HTML
          </button>
        </div>
      </header>

      <div className="flex flex-nowrap items-center gap-1 overflow-x-auto border-b border-slate-200 bg-slate-50 px-3 py-1.5 md:flex-wrap md:overflow-visible md:px-6 md:py-2 dark:border-slate-800 dark:bg-slate-950">
        <ToolbarBtn
          label="Toggle Outline"
          active={showOutline}
          onClick={() => setShowOutline((v: boolean) => !v)}
          icon={<span className="inline-flex items-center gap-1 text-xs"><ListTree className="h-4 w-4" />Outline</span>}
        />
        <ToolbarBtn
          label="Undo"
          active={false}
          onClick={() => editor?.chain().focus().undo().run()}
          icon={<Undo2 className="h-4 w-4" />}
        />
        <ToolbarBtn
          label="Redo"
          active={false}
          onClick={() => editor?.chain().focus().redo().run()}
          icon={<Redo2 className="h-4 w-4" />}
        />
        <ToolbarBtn
          label="Print"
          active={false}
          onClick={() => window.print()}
          icon={<Printer className="h-4 w-4" />}
        />
        <ToolbarBtn
          label="Clear Formatting"
          active={false}
          onClick={() => editor?.chain().focus().unsetAllMarks().clearNodes().run()}
          icon={<Eraser className="h-4 w-4" />}
        />
        <ToolbarBtn
          label="Format Painter"
          active={copiedFormat !== null}
          onClick={() => {
            if (!editor) return;
            if (copiedFormat === null) {
              setCopiedFormat({
                bold: editor.isActive('bold'),
                italic: editor.isActive('italic'),
                underline: editor.isActive('underline'),
              });
              setStatusNotice('Format copied — select target text and click Format Painter again.');
            } else {
              const chain = editor.chain().focus();
              if (copiedFormat.bold) chain.setBold();
              else chain.unsetBold();
              if (copiedFormat.italic) chain.setItalic();
              else chain.unsetItalic();
              if (copiedFormat.underline) chain.setUnderline();
              else chain.unsetUnderline();
              chain.run();
              setCopiedFormat(null);
            }
          }}
          icon={<PaintRoller className="h-4 w-4" />}
        />
        <select
          aria-label="Page layout mode"
          value={layoutMode}
          onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
            setLayoutMode(e.target.value as 'pages' | 'pageless')
          }
          className="rounded border border-slate-200 bg-white px-1.5 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-900"
        >
          <option value="pages">Pages</option>
          <option value="pageless">Pageless</option>
        </select>
        {layoutMode === 'pages' && (
          <>
            <select
              aria-label="Page size"
              value={pageSize}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                setPageSize(e.target.value as 'a4' | 'letter')
              }
              className="rounded border border-slate-200 bg-white px-1.5 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-900"
            >
              <option value="a4">A4</option>
              <option value="letter">Letter</option>
            </select>
            <select
              aria-label="Page margins"
              value={pageMargins}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                setPageMargins(e.target.value as 'normal' | 'narrow' | 'wide')
              }
              className="rounded border border-slate-200 bg-white px-1.5 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-900"
            >
              <option value="normal">Normal Margins</option>
              <option value="narrow">Narrow</option>
              <option value="wide">Wide</option>
            </select>
            <input
              type="text"
              aria-label="Watermark text"
              placeholder="Watermark…"
              value={watermarkText}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setWatermarkText(e.target.value)}
              className="w-24 rounded border border-slate-200 bg-white px-1.5 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />
          </>
        )}
        <ToolbarBtn
          label="Insert Page Break"
          active={false}
          onClick={(): void => {
            if (editor) insertPageBreak(editor);
          }}
          icon={<SeparatorHorizontal className="h-4 w-4" />}
        />
        <button
          type="button"
          onClick={() => {
            if (!editor) return;
            const tmp = document.createElement('div');
            tmp.innerHTML = editor.getHTML();
            const headings = Array.from(tmp.querySelectorAll('h1, h2, h3')).map(
              (h) => `<li>${h.textContent ?? ''}</li>`,
            );
            const tocHtml =
              headings.length > 0
                ? `<p><strong>Table of Contents</strong></p><ul>${headings.join('')}</ul>`
                : '<p><strong>Table of Contents</strong> (add headings to populate)</p>';
            editor.chain().focus().insertContent(tocHtml).run();
          }}
          className="rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          + TOC
        </button>
        <ToolbarBtn
          label="Focus Mode"
          active={focusMode}
          onClick={() => setFocusMode((v: boolean) => !v)}
          icon={<Maximize2 className="h-4 w-4" />}
        />
        <select
          aria-label="Zoom level"
          value={zoomPct}
          onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setZoomPct(Number(e.target.value))}
          className="rounded border border-slate-200 bg-white px-1.5 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-900"
        >
          <option value={75}>75%</option>
          <option value={100}>100%</option>
          <option value={125}>125%</option>
          <option value={150}>150%</option>
        </select>
        <div className="mx-1 h-5 w-px bg-slate-200 dark:bg-slate-800" />
        <select
          aria-label="Text style"
          onChange={(e: React.ChangeEvent<HTMLSelectElement>) => {
            const val: string = e.target.value;
            if (val === 'p') editor?.chain().focus().setParagraph().run();
            if (val === 'title') {
              editor?.chain().focus().toggleHeading({ level: 1 }).run();
            }
            if (val === 'subtitle') {
              editor?.chain().focus().toggleHeading({ level: 2 }).run();
            }
            if (val === 'h1') editor?.chain().focus().toggleHeading({ level: 1 }).run();
            if (val === 'h2') editor?.chain().focus().toggleHeading({ level: 2 }).run();
            if (val === 'h3') editor?.chain().focus().toggleHeading({ level: 3 }).run();
          }}
          className="rounded border border-slate-200 bg-white px-2 py-1 text-xs font-medium dark:border-slate-700 dark:bg-slate-900"
        >
          <option value="p">Normal text</option>
          <option value="title">Title</option>
          <option value="subtitle">Subtitle</option>
          <option value="h1">Heading 1</option>
          <option value="h2">Heading 2</option>
          <option value="h3">Heading 3</option>
        </select>
        <FontPicker value={docFontFamily} onChange={(family: string): void => updateDocTypography(family, docFontSizePx)} />
        <button
          type="button"
          onClick={() => setSpellCheck((v: boolean) => !v)}
          className={`rounded border px-2 py-1 text-[11px] font-medium ${
            spellCheck
              ? 'border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-sky-300'
              : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
          }`}
        >
          Spellcheck {spellCheck ? 'On' : 'Off'}
        </button>
        <div className="flex items-center rounded border border-slate-200 bg-white px-1 dark:border-slate-700 dark:bg-slate-900">
          <button
            type="button"
            aria-label="Decrease font size"
            onClick={(): void => updateDocTypography(docFontFamily, Math.max(11, docFontSizePx - 1))}
            className="px-1 text-xs font-bold"
          >
            -
          </button>
          <span className="px-1 text-[11px] font-medium">{docFontSizePx}</span>
          <button
            type="button"
            aria-label="Increase font size"
            onClick={(): void => updateDocTypography(docFontFamily, Math.min(28, docFontSizePx + 1))}
            className="px-1 text-xs font-bold"
          >
            +
          </button>
        </div>
        <div className="mx-1 h-5 w-px bg-slate-200 dark:bg-slate-800" />
        <ToolbarBtn
          label="Bold"
          active={editor?.isActive('bold') ?? false}
          onClick={() => editor?.chain().focus().toggleBold().run()}
          icon={<Bold className="h-4 w-4" />}
        />
        <ToolbarBtn
          label="Italic"
          active={editor?.isActive('italic') ?? false}
          onClick={() => editor?.chain().focus().toggleItalic().run()}
          icon={<Italic className="h-4 w-4" />}
        />
        <ToolbarBtn
          label="Underline"
          active={editor?.isActive('underline') ?? false}
          onClick={() => editor?.chain().focus().toggleUnderline().run()}
          icon={<UnderlineIcon className="h-4 w-4" />}
        />
        <ToolbarBtn
          label="Strikethrough"
          active={editor?.isActive('strike') ?? false}
          onClick={() => editor?.chain().focus().toggleStrike().run()}
          icon={<Strikethrough className="h-4 w-4" />}
        />
        <input
          type="color"
          aria-label="Text color"
          value={textColor}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
            setTextColor(e.target.value);
            editor?.chain().focus().setColor(e.target.value).run();
          }}
          className="h-6 w-6 cursor-pointer rounded border border-slate-200 bg-transparent p-0"
        />
        <ToolbarBtn
          label="Highlight"
          active={editor?.isActive('highlight') ?? false}
          onClick={() => editor?.chain().focus().toggleHighlight().run()}
          icon={<Highlighter className="h-4 w-4" />}
        />
        <ToolbarBtn
          label="Insert Link"
          active={showLinkBar}
          onClick={() => setShowLinkBar((v: boolean) => !v)}
          icon={<Link2 className="h-4 w-4" />}
        />
        <div className="mx-1 h-5 w-px bg-slate-200 dark:bg-slate-800" />
        <ToolbarBtn
          label="Align Left"
          active={editor?.isActive({ textAlign: 'left' }) ?? false}
          onClick={() => editor?.chain().focus().setTextAlign('left').run()}
          icon={<AlignLeft className="h-4 w-4" />}
        />
        <ToolbarBtn
          label="Align Center"
          active={editor?.isActive({ textAlign: 'center' }) ?? false}
          onClick={() => editor?.chain().focus().setTextAlign('center').run()}
          icon={<AlignCenter className="h-4 w-4" />}
        />
        <ToolbarBtn
          label="Align Right"
          active={editor?.isActive({ textAlign: 'right' }) ?? false}
          onClick={() => editor?.chain().focus().setTextAlign('right').run()}
          icon={<AlignRight className="h-4 w-4" />}
        />
        <ToolbarBtn
          label="Justify"
          active={editor?.isActive({ textAlign: 'justify' }) ?? false}
          onClick={() => editor?.chain().focus().setTextAlign('justify').run()}
          icon={<AlignJustify className="h-4 w-4" />}
        />
        <select
          aria-label="Line spacing"
          value={docLineHeight}
          onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setDocLineHeight(e.target.value)}
          className="rounded border border-slate-200 bg-white px-1.5 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-900"
        >
          <option value="1.15">1.15x</option>
          <option value="1.5">1.5x</option>
          <option value="1.65">1.65x</option>
          <option value="2.0">2.0x</option>
        </select>
        <select
          aria-label="Columns"
          value={layoutMode === 'pages' ? 1 : columnCount}
          onChange={(e: React.ChangeEvent<HTMLSelectElement>): void => {
            const columns: number = Number(e.target.value);
            if (columns !== 1 && columns !== 2 && columns !== 3) return;
            setColumnCount(columns);
            if (columns > 1) setLayoutMode('pageless');
          }}
          className="rounded border border-slate-200 bg-white px-1.5 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-900"
        >
          <option value={1}>1 Col</option>
          <option value={2}>2 Cols</option>
          <option value={3}>3 Cols</option>
        </select>
        <button
          type="button"
          title="Superscript"
          onClick={() => editor?.chain().focus().insertContent('<sup>2</sup>').run()}
          className="rounded px-1.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          x²
        </button>
        <button
          type="button"
          title="Subscript"
          onClick={() => editor?.chain().focus().insertContent('<sub>2</sub>').run()}
          className="rounded px-1.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          x₂
        </button>
        <div className="mx-1 h-5 w-px bg-slate-200 dark:bg-slate-800" />
        <ToolbarBtn
          label="Bullet List"
          active={editor?.isActive('bulletList') ?? false}
          onClick={() => editor?.chain().focus().toggleBulletList().run()}
          icon={<List className="h-4 w-4" />}
        />
        <ToolbarBtn
          label="Numbered List"
          active={editor?.isActive('orderedList') ?? false}
          onClick={() => { if (editor) toggleNumberedParagraphs(editor); }}
          icon={<ListOrdered className="h-4 w-4" />}
        />
        <ToolbarBtn
          label="Insert Checklist Item"
          active={false}
          onClick={() => editor?.chain().focus().insertContent('<p>☐ Task item</p>').run()}
          icon={<CheckSquare className="h-4 w-4" />}
        />
        <ToolbarBtn
          label="Insert Callout Box"
          active={false}
          onClick={() =>
            editor
              ?.chain()
              .focus()
              .insertContent('<blockquote><p><strong>Note:</strong> Important callout here.</p></blockquote>')
              .run()
          }
          icon={<Info className="h-4 w-4" />}
        />
        <ToolbarBtn
          label="Blockquote"
          active={editor?.isActive('blockquote') ?? false}
          onClick={() => editor?.chain().focus().toggleBlockquote().run()}
          icon={<Quote className="h-4 w-4" />}
        />
        <ToolbarBtn
          label="Code Block"
          active={editor?.isActive('codeBlock') ?? false}
          onClick={() => editor?.chain().focus().toggleCodeBlock().run()}
          icon={<Code className="h-4 w-4" />}
        />
        <ToolbarBtn
          label="Horizontal Divider"
          active={false}
          onClick={() => editor?.chain().focus().setHorizontalRule().run()}
          icon={<Minus className="h-4 w-4" />}
        />
        <ToolbarBtn
          label="Insert Table"
          active={false}
          onClick={() =>
            editor?.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
          }
          icon={<TableIcon className="h-4 w-4" />}
        />
        {editor?.isActive('table') && (
          <>
            <button
              type="button"
              onClick={() => editor.chain().focus().addRowAfter().run()}
              className="rounded px-1.5 py-0.5 text-[11px] font-medium text-blue-600 hover:bg-blue-50 dark:text-sky-400"
            >
              +Row
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().addColumnAfter().run()}
              className="rounded px-1.5 py-0.5 text-[11px] font-medium text-blue-600 hover:bg-blue-50 dark:text-sky-400"
            >
              +Col
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().deleteRow().run()}
              className="rounded px-1.5 py-0.5 text-[11px] font-medium text-rose-600 hover:bg-rose-50"
            >
              -Row
            </button>
          </>
        )}
        <ToolbarBtn
          label="Insert Image"
          active={false}
          onClick={() => void handleInsertImage()}
          icon={<ImagePlus className="h-4 w-4" />}
        />
        <ToolbarBtn
          label="Attach Local Video"
          active={false}
          onClick={() => void handleAttachMedia('video')}
          icon={<Film className="h-4 w-4" />}
        />
        <ToolbarBtn
          label="Attach Slide Deck"
          active={false}
          onClick={() => void handleAttachMedia('slides')}
          icon={<Presentation className="h-4 w-4" />}
        />
        <button
          type="button"
          title="Insert Table of Contents"
          onClick={() => {
            if (!editor) return;
            const tocItems: string =
              outlineHeadings.length > 0
                ? outlineHeadings
                    .map((h: DocOutlineHeading) => `<li>${h.text}</li>`)
                    .join('')
                : '<li>Section 1</li><li>Section 2</li>';
            editor
              .chain()
              .focus()
              .insertContent(`<h3>Table of Contents</h3><ul>${tocItems}</ul><hr />`)
              .run();
          }}
          className="rounded px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          TOC
        </button>
        <button
          type="button"
          title="Insert Math Equation"
          onClick={() => {
            const eq: string | null = window.prompt('Enter formula / equation:', 'E = mc²');
            if (eq && editor) {
              editor
                .chain()
                .focus()
                .insertContent(`<p><code>∑ ${eq}</code></p>`)
                .run();
            }
          }}
          className="rounded px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          ∑ Math
        </button>
      </div>

      {showLinkBar && (
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50 px-6 py-2 text-xs dark:border-slate-800 dark:bg-slate-950">
          <input
            type="text"
            placeholder="Display text…"
            value={linkLabel}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setLinkLabel(e.target.value)}
            className="rounded border border-slate-300 px-2 py-1 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          />
          <input
            type="url"
            placeholder="https://example.com"
            value={linkUrl}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setLinkUrl(e.target.value)}
            className="w-64 rounded border border-slate-300 px-2 py-1 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          />
          <button
            type="button"
            onClick={handleInsertLink}
            className="rounded bg-blue-600 px-3 py-1 font-medium text-white hover:bg-blue-700"
          >
            Insert Link
          </button>
        </div>
      )}

      {showTemplates && (
        <div className="grid grid-cols-1 gap-3 border-b border-slate-200 bg-slate-50 px-6 py-4 sm:grid-cols-4 dark:border-slate-800 dark:bg-slate-950">
          {DOC_TEMPLATES.map((tpl: DocTemplate) => (
            <button
              key={tpl.id}
              type="button"
              onClick={() => handleApplyTemplate(tpl)}
              className="rounded-lg border border-slate-200 bg-white p-3 text-left hover:border-blue-500 dark:border-slate-700 dark:bg-slate-900"
            >
              <div className="text-xs font-semibold text-slate-900 dark:text-white">{tpl.name}</div>
              <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                {tpl.description}
              </div>
            </button>
          ))}
        </div>
      )}

      {showFindBar && (
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50 px-6 py-2 text-xs dark:border-slate-800 dark:bg-slate-950">
          <input
            type="text"
            placeholder="Find text…"
            value={findText}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setFindText(e.target.value)}
            className="rounded border border-slate-300 px-2 py-1 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          />
          <input
            type="text"
            placeholder="Replace with…"
            value={replaceText}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setReplaceText(e.target.value)}
            className="rounded border border-slate-300 px-2 py-1 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          />
          <button
            type="button"
            onClick={handleReplaceAll}
            className="rounded bg-blue-600 px-3 py-1 font-medium text-white hover:bg-blue-700"
          >
            Replace All
          </button>
        </div>
      )}

      {statusNotice && (
        <div className="border-b border-blue-200 bg-blue-50 px-6 py-2 text-xs text-blue-700 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-300">
          {statusNotice}
        </div>
      )}

      <div className="relative flex flex-1 overflow-hidden">
        {showOutline && !focusMode && (
          <aside className="absolute inset-y-0 left-0 z-30 w-60 shrink-0 overflow-y-auto border-r border-slate-200 bg-slate-50/95 p-3 shadow-xl backdrop-blur-sm md:static md:z-auto md:w-56 md:bg-slate-50/70 md:shadow-none dark:border-slate-800 dark:bg-slate-900/95 md:dark:bg-slate-900">
            <div className="mb-2 flex items-center justify-between px-2 text-xs font-semibold text-slate-600 dark:text-slate-300">
              Document tabs
              <button type="button" aria-label="Close document sidebar" title="Close document sidebar" onClick={(): void => setShowOutline(false)} className="rounded-md px-2 py-1 text-lg leading-none text-slate-700 hover:bg-white dark:text-slate-200 dark:hover:bg-slate-800">×</button>
            </div>
            <div className="mb-3 rounded-full bg-blue-100/90 px-3 py-1.5 text-xs font-semibold text-blue-800 dark:bg-blue-950/60 dark:text-sky-300">
              {doc.title || 'Tab 1'}
            </div>
            <div className="mb-1.5 px-2 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Outline
            </div>
            {outlineHeadings.length === 0 ? (
              <p className="px-2 text-xs text-slate-400">Add headings to see an outline.</p>
            ) : (
              <ul className="ml-2 space-y-1 border-l border-slate-200 pl-2.5 dark:border-slate-700">
                {outlineHeadings.map((h: DocOutlineHeading) => (
                  <li
                    key={h.id}
                    style={{ paddingLeft: `${(h.level - 1) * 10}px` }}
                    className="truncate rounded px-1.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    {h.text}
                  </li>
                ))}
              </ul>
            )}
          </aside>
        )}

        <div ref={docsScrollRef} className="flex-1 overflow-y-auto bg-slate-200/70 p-2 sm:p-4 md:p-6 dark:bg-slate-950">
          <div
            className="mx-auto"
            style={{
              maxWidth:
                layoutMode === 'pageless'
                  ? '960px'
                  : pageSize === 'a4'
                    ? '794px'
                    : '816px',
            }}
          >
            <div
              title="Click ruler to adjust page margins (1″ Narrow · 2–6″ Normal · 7–8″ Wide)"
              className="mb-2 hidden items-center justify-between rounded border border-slate-200 bg-white px-8 py-1 text-[10px] font-medium text-slate-400 select-none md:flex dark:border-slate-800 dark:bg-slate-900"
            >
              {[1, 2, 3, 4, 5, 6, 7, 8].map((inch: number) => (
                <button
                  key={inch}
                  type="button"
                  onClick={() =>
                    setPageMargins(inch <= 1 ? 'narrow' : inch >= 7 ? 'wide' : 'normal')
                  }
                  className={`rounded px-1 hover:bg-blue-50 hover:text-blue-600 ${
                    (pageMargins === 'narrow' && inch === 1) ||
                    (pageMargins === 'normal' && inch === 2) ||
                    (pageMargins === 'wide' && inch === 7)
                      ? 'font-bold text-blue-600 dark:text-sky-400'
                      : ''
                  }`}
                >
                  {inch}″
                </button>
              ))}
            </div>
            <div
              style={{
                transform: `scale(${zoomPct / 100})`,
                transformOrigin: 'top center',
              }}
              className="relative"
            >
              {layoutMode === 'pages' ? (
                <div className="pointer-events-none flex flex-col gap-6">
                  {Array.from({ length: pageCount }, (_v, idx: number) => (
                    <div
                      key={idx}
                      style={{ height: pageHeight }}
                      className="relative flex flex-col justify-between overflow-hidden rounded-sm border border-slate-300 bg-white px-12 py-5 shadow-md dark:border-slate-800 dark:bg-slate-900"
                    >
                      {watermarkText.trim().length > 0 && (
                        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                          <span className="-rotate-45 text-6xl font-black uppercase tracking-widest text-slate-200/60 dark:text-slate-800/50">
                            {watermarkText}
                          </span>
                        </div>
                      )}
                      <div className="border-b border-dashed border-slate-100 pb-1 text-right text-[10px] text-slate-400 dark:border-slate-800">
                        {headerText || ' '}
                      </div>
                      <div className="flex items-center justify-between border-t border-dashed border-slate-100 pt-1 text-[10px] text-slate-400 dark:border-slate-800">
                        <span>{footerText}</span>
                        <span>
                          Page {idx + 1} of {pageCount}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}

              <div
                style={{
                  fontFamily: docFontFamily,
                  fontSize: `${docFontSizePx}px`,
                  lineHeight: docLineHeight,
                  columnCount: layoutMode === 'pageless' ? columnCount : 1,
                  columnGap: '2rem',
                  padding:
                    typeof window !== 'undefined' && window.innerWidth < 768
                      ? '18px 18px'
                      : `${pageVerticalMargin}px ${pageHorizontalMargin}px`,
                }}
                className={layoutMode === 'pages'
                  ? 'absolute inset-x-0 top-0'
                  : 'relative min-h-[640px] rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900'}
              >
                <div spellCheck={spellCheck} data-layout={layoutMode} className="tiptap-editor text-slate-900 dark:text-slate-100">
                  <EditorContent editor={editor} />
                </div>
              </div>
            </div>

            {doc.embeddedMedia.length > 0 && (
              <div className="mt-8 space-y-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Attached Local Media
                </h3>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  {doc.embeddedMedia.map((item: EmbeddedMediaItem) => (
                    <div
                      key={item.id}
                      className="rounded-lg border border-slate-200 p-3 dark:border-slate-700"
                    >
                      <div className="mb-2 text-xs font-medium text-slate-700 dark:text-slate-200">
                        {item.title}
                      </div>
                      {item.kind === 'video' ? (
                        <video controls src={item.sourcePath} className="w-full rounded-md" />
                      ) : (
                        <div className="rounded bg-slate-50 p-3 text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                          Linked Presentation: {item.sourcePath}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {showComments && (
          <aside className="w-64 shrink-0 space-y-3 overflow-y-auto border-l border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-500">
              Comments
              <button type="button" aria-label="Close comments sidebar" title="Close comments sidebar" onClick={(): void => setShowComments(false)} className="rounded-md px-2 py-1 text-lg leading-none text-slate-700 hover:bg-white dark:text-slate-200 dark:hover:bg-slate-800">×</button>
            </div>
            <div className="space-y-1.5">
              <textarea
                rows={2}
                placeholder="Add a comment…"
                value={commentInput}
                onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setCommentInput(e.target.value)}
                className="w-full rounded border border-slate-200 p-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
              <button
                type="button"
                onClick={handleAddComment}
                className="w-full rounded bg-blue-600 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
              >
                Add Comment
              </button>
            </div>
            <ul className="space-y-2">
              {(doc.comments ?? []).map((c: DocComment) => (
                <li
                  key={c.id}
                  className={`rounded-lg border p-2.5 text-xs ${
                    c.resolved
                      ? 'border-slate-100 bg-slate-50 opacity-60 dark:border-slate-800 dark:bg-slate-950'
                      : 'border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <div className="font-semibold text-slate-800 dark:text-slate-200">{c.author}</div>
                  <p className="mt-1 text-slate-600 dark:text-slate-300">{c.text}</p>
                  <div className="mt-2 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setDoc((prev: DocDocument) => ({
                          ...prev,
                          comments: (prev.comments ?? []).map((item: DocComment) =>
                            item.id === c.id ? { ...item, resolved: !item.resolved } : item,
                          ),
                        }));
                        markDirty();
                      }}
                      className="inline-flex items-center gap-1 text-[11px] text-emerald-600 hover:underline"
                    >
                      <Check className="h-3 w-3" />
                      {c.resolved ? 'Reopen' : 'Resolve'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDoc((prev: DocDocument) => ({
                          ...prev,
                          comments: (prev.comments ?? []).filter((item: DocComment) => item.id !== c.id),
                        }));
                        markDirty();
                      }}
                      className="inline-flex items-center gap-1 text-[11px] text-rose-500 hover:underline"
                    >
                      <Trash2 className="h-3 w-3" />
                      Delete
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </aside>
        )}

        {showSnapshots && (
          <aside className="w-64 shrink-0 space-y-3 overflow-y-auto border-l border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Version History
              </span>
              <button
                type="button"
                onClick={handleCreateSnapshot}
                className="rounded bg-blue-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-blue-700"
              >
                Save Snapshot
              </button>
              <button type="button" aria-label="Close version history sidebar" title="Close version history sidebar" onClick={(): void => setShowSnapshots(false)} className="rounded-md px-2 py-1 text-lg leading-none text-slate-700 hover:bg-white dark:text-slate-200 dark:hover:bg-slate-800">×</button>
            </div>
            {(doc.snapshots ?? []).length === 0 ? (
              <p className="text-xs text-slate-400">No snapshots yet. Save one before big edits.</p>
            ) : (
              <ul className="space-y-2">
                {(doc.snapshots ?? []).map((snap: DocSnapshot) => (
                  <li
                    key={snap.id}
                    className="rounded-lg border border-slate-200 p-2.5 text-xs dark:border-slate-700"
                  >
                    <div className="font-medium text-slate-800 dark:text-slate-200">
                      {snap.label}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRestoreSnapshot(snap)}
                      className="mt-1.5 text-[11px] font-semibold text-blue-600 hover:underline dark:text-sky-400"
                    >
                      Restore this version
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </aside>
        )}
      </div>
    </div>
  );
};

interface ToolbarBtnProps {
  readonly label: string;
  readonly active: boolean;
  readonly onClick: () => void;
  readonly icon: React.ReactNode;
}

const ToolbarBtn: React.FC<ToolbarBtnProps> = ({ label, active, onClick, icon }) => (
  <button
    type="button"
    title={label}
    aria-label={label}
    onClick={onClick}
    className={`rounded-md p-1.5 transition ${
      active
        ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/60 dark:text-sky-300'
        : 'text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800'
    }`}
  >
    {icon}
  </button>
);
