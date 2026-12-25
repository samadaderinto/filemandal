import { Node, type CommandProps, type Editor } from '@tiptap/react';
import { type Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView, type NodeView } from '@tiptap/pm/view';
import { paginateBlocks, type PageBlock, type PageLayout, type PageSpacer } from '../../engines/documentPagination';

interface PaginationState {
  readonly decorations: DecorationSet;
  readonly signature: string | null;
}

const paginationKey: PluginKey<PaginationState> = new PluginKey<PaginationState>('visualPagination');

export const PageBreak: ReturnType<typeof Node.create> = Node.create({
  name: 'pageBreak',
  group: 'block',
  atom: true,

  parseHTML(): Array<{ readonly tag: string; readonly priority: number }> {
    return [{ tag: 'hr[data-page-break="true"]', priority: 1000 }];
  },

  renderHTML(): ['hr', Record<string, string>] {
    return ['hr', { 'data-page-break': 'true' }];
  },

  addNodeView(): () => NodeView {
    return (): NodeView => {
      const dom: HTMLHRElement = document.createElement('hr');
      dom.dataset['pageBreak'] = 'true';
      dom.setAttribute('contenteditable', 'false');
      dom.setAttribute('aria-label', 'Page break');
      return { dom };
    };
  },

  addProseMirrorPlugins(): Plugin<PaginationState>[] {
    return [new Plugin<PaginationState>({
      key: paginationKey,
      state: {
        init: (): PaginationState => ({ decorations: DecorationSet.empty, signature: null }),
        apply: (transaction: Transaction, current: PaginationState): PaginationState => {
          const update: unknown = transaction.getMeta(paginationKey);
          if (isPaginationUpdate(update)) return update;
          if (!transaction.docChanged) return current;
          return {
            decorations: current.decorations.map(transaction.mapping, transaction.doc),
            signature: null,
          };
        },
      },
      props: {
        decorations: (state: EditorState): DecorationSet | undefined =>
          paginationKey.getState(state)?.decorations,
      },
    })];
  },
});

function isPaginationUpdate(value: unknown): value is PaginationState {
  return typeof value === 'object' && value !== null &&
    'decorations' in value && value.decorations instanceof DecorationSet &&
    'signature' in value && typeof value.signature === 'string';
}

export function insertPageBreak(editor: Editor): boolean {
  return editor.chain().focus().command(({ tr }: CommandProps): boolean => {
    const marker: ProseMirrorNode | undefined = tr.doc.type.schema.nodes['pageBreak']?.create();
    const paragraph: ProseMirrorNode | undefined = tr.doc.type.schema.nodes['paragraph']?.create();
    if (!marker || !paragraph) return false;
    tr.deleteSelection();
    const { $from } = tr.selection;
    let boundary: number;
    if ($from.depth === 1 && $from.parent.isTextblock) {
      if ($from.parentOffset === 0) {
        boundary = $from.before(1);
        tr.insert(boundary, marker);
      } else if ($from.parentOffset < $from.parent.content.size) {
        tr.split($from.pos);
        boundary = $from.pos + 1;
        tr.insert(boundary, marker);
      } else {
        boundary = $from.after(1);
        tr.insert(boundary, [marker, paragraph]);
      }
    } else {
      // Inside a table or list, break after that top-level block.
      boundary = $from.depth > 0 ? $from.after(1) : $from.pos;
      tr.insert(boundary, [marker, paragraph]);
    }
    tr.setSelection(TextSelection.create(tr.doc, boundary + marker.nodeSize + 1));
    return true;
  }).scrollIntoView().run();
}

export interface EditorPageGeometry {
  readonly stride: number;
  readonly contentHeight: number;
}

export function layoutPageBreaks(view: EditorView, geometry: EditorPageGeometry | null): number {
  const root: HTMLElement = view.dom;
  const container: HTMLElement | null = root.parentElement;
  const blocks: PageBlock[] = [];
  if (geometry && container) {
    container.dataset['measuringPages'] = 'true';
    try {
      const rootRect: DOMRect = root.getBoundingClientRect();
      const scale: number = (root.offsetWidth && rootRect.width / root.offsetWidth) || 1;
      view.state.doc.forEach((node: ProseMirrorNode, position: number): void => {
        const element: globalThis.Node | null = view.nodeDOM(position);
        if (!(element instanceof HTMLElement)) return;
        const rect: DOMRect = element.getBoundingClientRect();
        blocks.push({
          position,
          top: (rect.top - rootRect.top) / scale,
          bottom: (rect.bottom - rootRect.top) / scale,
          kind: node.type.name === 'pageBreak' ? 'break' : 'content',
        });
      });
    } finally {
      delete container.dataset['measuringPages'];
    }
  }

  const layout: PageLayout = geometry
    ? paginateBlocks(blocks, geometry.stride, geometry.contentHeight)
    : { pageCount: 1, spacers: [] };
  const signature: string = JSON.stringify(layout.spacers);
  if (paginationKey.getState(view.state)?.signature !== signature) {
    const decorations: Decoration[] = layout.spacers.map((spacer: PageSpacer): Decoration => {
      if (spacer.kind === 'break') {
        return Decoration.node(spacer.position, spacer.position + 1, { style: `--page-break-height: ${spacer.height}px` });
      }
      return Decoration.widget(spacer.position, (): HTMLElement => {
        const gap: HTMLDivElement = document.createElement('div');
        gap.className = 'doc-flow-gap';
        gap.style.height = `${spacer.height}px`;
        gap.setAttribute('aria-hidden', 'true');
        return gap;
      }, { side: -1, key: `page-gap-${spacer.position}-${spacer.height}` });
    });
    const update: PaginationState = {
      decorations: DecorationSet.create(view.state.doc, decorations),
      signature,
    };
    view.dispatch(view.state.tr.setMeta(paginationKey, update).setMeta('addToHistory', false));
  }
  return layout.pageCount;
}
