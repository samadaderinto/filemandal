import { describe, expect, it } from 'vitest';
import { diagramThumbnail, parseHomePreview } from '../src/engines/homePreview';

describe('Home preview content', (): void => {
  it('uses the active worksheet and preserves real grid coordinates', (): void => {
    const input: string = JSON.stringify({
      title: 'Q1 Workbook', activeTabId: 'expenses', tabs: [
        { id: 'draft', cells: { A1: { raw: 'Not the active tab' } } },
        { id: 'expenses', cells: { C11: { raw: 'Expenses' }, D12: { raw: '190' } } },
      ],
    });
    const result: ReturnType<typeof parseHomePreview> = parseHomePreview('sheets', input, 'sample.fmsheet.json');
    if (!result.ok || result.value.content.kind !== 'sheet') throw new Error('Missing worksheet preview');
    expect(result.value.title).toBe('Q1 Workbook');
    expect(result.value.content.headers).toEqual(['C', 'D', 'E', 'F']);
    expect(result.value.content.rows.slice(0, 2)).toEqual([['Expenses', '', '', ''], ['', '190', '', '']]);
  });

  it('renders saved diagram nodes and fits a Whiteboard with off-origin content', (): void => {
    const diagram: ReturnType<typeof parseHomePreview> = parseHomePreview(
      'diagram', JSON.stringify({ kind: 'flowchart', code: 'flowchart LR\nA[Plan] --> B[Ship]' }), 'diagram',
    );
    if (!diagram.ok || diagram.value.content.kind !== 'diagram') throw new Error('Missing diagram thumbnail');
    expect(diagramThumbnail(diagram.value.content, true)).toContain('>Ship</text>');
    const whiteboard: ReturnType<typeof parseHomePreview> = parseHomePreview('whiteboard', JSON.stringify({
      elements: [{ id: 'note', kind: 'text', x: -500, y: 200, width: 200, height: 50, text: 'Design sketch' }],
    }), 'whiteboard');
    if (!whiteboard.ok || whiteboard.value.content.kind !== 'svg') throw new Error('Missing Whiteboard thumbnail');
    expect(whiteboard.value.content.markup).toContain('viewBox="-512 188 224 74"');
    expect(whiteboard.value.content.markup).toContain('>Design sketch</text>');
  });

  it('handles malformed native files using a typed error', (): void => {
    expect(parseHomePreview('doc', '{', 'broken.fmdoc.json')).toMatchObject({ ok: false, error: { code: 'PARSE_FAILED' } });
  });
});
