import type { Editor } from '@tiptap/react';
import { Fragment, Slice, type Node as DocumentNode } from '@tiptap/pm/model';

interface Prefix { readonly number: number; readonly length: number }

function prefix(node: DocumentNode): Prefix | null {
  if (node.type.name !== 'paragraph') return null;
  const match: RegExpMatchArray | null = node.textContent.match(/^(\d{1,4})[.)]?[\s\u00a0]+/u);
  return match ? { number: Number(match[1]), length: match[0].length } : null;
}

export function normalizeNumberedPaste(slice: Slice): Slice {
  const nodes: DocumentNode[] = [];
  slice.content.forEach((node: DocumentNode): void => { nodes.push(node); });
  const output: DocumentNode[] = [];
  let changed: boolean = false;
  for (let i: number = 0; i < nodes.length;) {
    const first: DocumentNode = nodes[i]!;
    const start: Prefix | null = prefix(first);
    let end: number = i + 1;
    while (start && end < nodes.length && prefix(nodes[end]!)?.number === start.number + end - i) end++;
    const { orderedList, listItem } = first.type.schema.nodes;
    if (start && end > i + 1 && orderedList && listItem) {
      const items: DocumentNode[] = nodes.slice(i, end).map((node: DocumentNode): DocumentNode =>
        listItem.create(null, node.copy(node.content.cut(prefix(node)!.length))));
      output.push(orderedList.create({ start: start.number }, items));
      changed = true;
    } else output.push(first);
    i = end;
  }
  return changed ? new Slice(Fragment.fromArray(output), output[0]?.type.name === 'orderedList' ? 0 : slice.openStart,
    output.at(-1)?.type.name === 'orderedList' ? 0 : slice.openEnd) : slice;
}

export function toggleNumberedParagraphs(editor: Editor): void {
  const { selection, doc } = editor.state;
  if (!selection.empty && selection.$from.depth === 1 && selection.$to.depth === 1) {
    const from: number = selection.$from.before();
    const to: number = selection.$to.after();
    const original: Slice = doc.slice(from, to);
    const normalized: Slice = normalizeNumberedPaste(original);
    if (normalized !== original && normalized.content.childCount === 1) {
      editor.view.dispatch(editor.state.tr.replaceRange(from, to, normalized));
      editor.view.focus();
      return;
    }
  }
  editor.chain().focus().toggleOrderedList().run();
}
