import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Search } from 'lucide-react';
import { type PdfOutlineItem } from '../engines/pdfRenderEngine';

interface PdfOutlineTreeProps {
  readonly items: ReadonlyArray<PdfOutlineItem>;
  readonly currentPage: number;
  readonly onSelectPage: (pageNumber: number) => void;
}

function filterOutline(
  items: ReadonlyArray<PdfOutlineItem>,
  query: string,
): ReadonlyArray<PdfOutlineItem> {
  if (!query) return items;
  const q: string = query.toLowerCase();
  const out: PdfOutlineItem[] = [];
  for (const item of items) {
    const filteredChildren: ReadonlyArray<PdfOutlineItem> = filterOutline(item.children, query);
    if (item.title.toLowerCase().includes(q) || filteredChildren.length > 0) {
      out.push({ ...item, children: filteredChildren });
    }
  }
  return out;
}

export const PdfOutlineTree: React.FC<PdfOutlineTreeProps> = ({
  items,
  currentPage,
  onSelectPage,
}) => {
  const [query, setQuery] = useState<string>('');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const visibleItems: ReadonlyArray<PdfOutlineItem> = useMemo(
    () => filterOutline(items, query.trim()),
    [items, query],
  );

  const toggleCollapse = (id: string): void => {
    setCollapsed((prev: Set<string>): Set<string> => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const renderNode = (item: PdfOutlineItem, depth: number): React.ReactNode => {
    const hasChildren: boolean = item.children.length > 0;
    const isCollapsed: boolean = collapsed.has(item.id) && query.trim().length === 0;
    const isActive: boolean = item.pageNumber !== null && item.pageNumber === currentPage;

    return (
      <div key={item.id}>
        <div
          style={{ paddingLeft: `${depth * 12 + 4}px` }}
          className={`flex items-center gap-1 rounded-md py-1 pr-1.5 text-xs transition ${
            isActive
              ? 'bg-blue-100 font-semibold text-blue-700 dark:bg-sky-950/60 dark:text-sky-300'
              : 'text-slate-700 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800'
          }`}
        >
          {hasChildren ? (
            <button
              type="button"
              aria-label={isCollapsed ? `Expand ${item.title}` : `Collapse ${item.title}`}
              onClick={() => toggleCollapse(item.id)}
              className="shrink-0 rounded p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            >
              {isCollapsed ? (
                <ChevronRight className="h-3 w-3" />
              ) : (
                <ChevronDown className="h-3 w-3" />
              )}
            </button>
          ) : (
            <span className="w-4 shrink-0" />
          )}
          <button
            type="button"
            disabled={item.pageNumber === null}
            onClick={() => {
              if (item.pageNumber !== null) onSelectPage(item.pageNumber);
            }}
            className="flex min-w-0 flex-1 items-center justify-between gap-1.5 text-left"
            title={item.title}
          >
            <span className="truncate">{item.title}</span>
            {item.pageNumber !== null && (
              <span className="shrink-0 text-[10px] text-slate-400 dark:text-slate-500">
                {item.pageNumber}
              </span>
            )}
          </button>
        </div>
        {hasChildren && !isCollapsed && (
          <div>{item.children.map((child) => renderNode(child, depth + 1))}</div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-400" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search outline…"
          aria-label="Search outline"
          className="w-full rounded-md border border-slate-200 bg-white py-1 pl-6 pr-2 text-[11px] text-slate-700 placeholder:text-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
        />
      </div>
      {visibleItems.length === 0 ? (
        <p className="px-1 py-2 text-[11px] text-slate-400 dark:text-slate-500">
          {items.length === 0
            ? 'No embedded outline in this PDF.'
            : 'No outline headings match your search.'}
        </p>
      ) : (
        <div className="space-y-0.5">{visibleItems.map((item) => renderNode(item, 0))}</div>
      )}
    </div>
  );
};
