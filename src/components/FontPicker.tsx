import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

export interface FontOption {
  readonly label: string;
  readonly value: string;
  readonly category: 'sans' | 'serif' | 'mono' | 'display';
}

export const WORKSPACE_FONTS: ReadonlyArray<FontOption> = [
  { label: 'Arial', value: 'Arial, Helvetica, sans-serif', category: 'sans' },
  { label: 'Inter', value: 'Inter, -apple-system, BlinkMacSystemFont, sans-serif', category: 'sans' },
  { label: 'Helvetica Neue', value: '"Helvetica Neue", Helvetica, Arial, sans-serif', category: 'sans' },
  { label: 'Avenir Next', value: '"Avenir Next", Avenir, sans-serif', category: 'sans' },
  { label: 'SF Pro', value: '-apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif', category: 'sans' },
  { label: 'Verdana', value: 'Verdana, Geneva, sans-serif', category: 'sans' },
  { label: 'Trebuchet MS', value: '"Trebuchet MS", sans-serif', category: 'sans' },
  { label: 'Gill Sans', value: '"Gill Sans", "Gill Sans MT", sans-serif', category: 'sans' },
  { label: 'Futura', value: 'Futura, "Trebuchet MS", sans-serif', category: 'sans' },
  { label: 'Optima', value: 'Optima, Segoe, sans-serif', category: 'sans' },
  { label: 'Times New Roman', value: '"Times New Roman", Times, serif', category: 'serif' },
  { label: 'Georgia', value: 'Georgia, serif', category: 'serif' },
  { label: 'Garamond', value: 'Garamond, "EB Garamond", Baskerville, serif', category: 'serif' },
  { label: 'Palatino', value: '"Palatino Linotype", "Book Antiqua", Palatino, serif', category: 'serif' },
  { label: 'Baskerville', value: 'Baskerville, "Times New Roman", serif', category: 'serif' },
  { label: 'Didot', value: 'Didot, "Bodoni MT", serif', category: 'serif' },
  { label: 'Courier New', value: '"Courier New", Courier, monospace', category: 'mono' },
  { label: 'Menlo', value: 'Menlo, Monaco, Consolas, monospace', category: 'mono' },
  { label: 'Monaco', value: 'Monaco, Menlo, monospace', category: 'mono' },
  { label: 'American Typewriter', value: '"American Typewriter", Courier, serif', category: 'display' },
  { label: 'Comic Sans MS', value: '"Comic Sans MS", "Comic Sans", cursive', category: 'display' },
  { label: 'Impact', value: 'Impact, Haettenschweiler, "Arial Narrow Bold", sans-serif', category: 'display' },
];

const RECENT_FONTS_KEY = 'filemandal:recent-fonts';

function loadRecentFonts(): ReadonlyArray<string> {
  try {
    const raw: string | null = localStorage.getItem(RECENT_FONTS_KEY);
    if (!raw) return ['Arial, Helvetica, sans-serif', 'Georgia, serif', '"Courier New", Courier, monospace'];
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === 'string').slice(0, 4);
    }
  } catch {
    // ignore storage errors
  }
  return ['Arial, Helvetica, sans-serif', 'Georgia, serif'];
}

export interface FontPickerProps {
  readonly value: string;
  readonly onChange: (fontFamily: string) => void;
  readonly compact?: boolean;
}

export const FontPicker: React.FC<FontPickerProps> = ({ value, onChange, compact = false }) => {
  const [open, setOpen] = useState<boolean>(false);
  const [recentFonts, setRecentFonts] = useState<ReadonlyArray<string>>(() => loadRecentFonts());
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent): void => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', onOutside);
    return (): void => window.removeEventListener('mousedown', onOutside);
  }, [open]);

  const currentOption: FontOption =
    WORKSPACE_FONTS.find((f) => f.value === value || value.toLowerCase().includes(f.label.toLowerCase())) ??
    WORKSPACE_FONTS[0]!;

  const handleSelect = (fontVal: string): void => {
    onChange(fontVal);
    setOpen(false);
    const updated: ReadonlyArray<string> = [
      fontVal,
      ...recentFonts.filter((f) => f !== fontVal),
    ].slice(0, 4);
    setRecentFonts(updated);
    try {
      localStorage.setItem(RECENT_FONTS_KEY, JSON.stringify(updated));
    } catch {
      // ignore storage errors
    }
  };

  return (
    <div ref={containerRef} className="relative inline-block">
      <button
        type="button"
        aria-label="Font family"
        onClick={() => setOpen((o: boolean) => !o)}
        style={{ fontFamily: currentOption.value }}
        className={`inline-flex items-center justify-between gap-1.5 rounded border border-slate-200 bg-white text-left text-xs font-medium text-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 ${
          compact ? 'w-28 px-2 py-1' : 'w-36 px-2.5 py-1'
        }`}
      >
        <span className="truncate">{currentOption.label}</span>
        <ChevronDown className="h-3 w-3 shrink-0 text-slate-400" />
      </button>
      {open && (
        <div className="absolute left-0 top-full z-50 mt-1 max-h-80 w-60 overflow-y-auto rounded-xl border border-slate-200 bg-white py-1.5 shadow-xl dark:border-slate-700 dark:bg-slate-900">
          <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Recent
          </div>
          {recentFonts.map((rf: string) => {
            const opt = WORKSPACE_FONTS.find((f) => f.value === rf);
            if (!opt) return null;
            const active: boolean = opt.value === currentOption.value;
            return (
              <button
                key={`recent-${opt.label}`}
                type="button"
                onClick={() => handleSelect(opt.value)}
                style={{ fontFamily: opt.value }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-slate-800 hover:bg-blue-50 dark:text-slate-100 dark:hover:bg-slate-800"
              >
                <span className="w-3.5 shrink-0 text-blue-600">
                  {active && <Check className="h-3.5 w-3.5" />}
                </span>
                <span className="truncate">{opt.label}</span>
              </button>
            );
          })}
          <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
          <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            All Fonts ({WORKSPACE_FONTS.length})
          </div>
          {WORKSPACE_FONTS.map((opt: FontOption) => {
            const active: boolean = opt.value === currentOption.value;
            return (
              <button
                key={opt.label}
                type="button"
                onClick={() => handleSelect(opt.value)}
                style={{ fontFamily: opt.value }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-slate-800 hover:bg-blue-50 dark:text-slate-100 dark:hover:bg-slate-800"
              >
                <span className="w-3.5 shrink-0 text-blue-600">
                  {active && <Check className="h-3.5 w-3.5" />}
                </span>
                <span className="truncate">{opt.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

export type TextStylePresetId = 'normal' | 'title' | 'subtitle' | 'h1' | 'h2' | 'h3';

export interface TextStylePreset {
  readonly id: TextStylePresetId;
  readonly label: string;
  readonly fontSize: number;
  readonly bold: boolean;
}

export const TEXT_STYLE_PRESETS: ReadonlyArray<TextStylePreset> = [
  { id: 'normal', label: 'Normal text', fontSize: 15, bold: false },
  { id: 'title', label: 'Title', fontSize: 34, bold: true },
  { id: 'subtitle', label: 'Subtitle', fontSize: 22, bold: false },
  { id: 'h1', label: 'Heading 1', fontSize: 26, bold: true },
  { id: 'h2', label: 'Heading 2', fontSize: 20, bold: true },
  { id: 'h3', label: 'Heading 3', fontSize: 16, bold: true },
];
