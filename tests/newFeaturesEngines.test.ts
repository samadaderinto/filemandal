import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { renderDiagramToSvg } from '../src/engines/diagramEngine';
import { slidesToPptxBytes } from '../src/engines/pptxEngine';
import { evaluateCellDisplay, parseSparklineMarker, sheetsToMarkdownTable } from '../src/engines/sheetsEngine';
import { type SlideDeck, type SheetDocument } from '../src/shared/models';

describe('New features across engines', () => {
  it('exports a SlideDeck to a real OOXML .pptx archive', async () => {
    const deck: SlideDeck = {
      id: 'deck-1',
      title: 'Q4 Deck',
      updatedAt: Date.now(),
      slides: [
        {
          id: 's1',
          title: 'Intro',
          backgroundColor: '#FFFFFF',
          notes: '',
          elements: [
            {
              id: 'el1',
              kind: 'text',
              x: 40,
              y: 40,
              width: 400,
              height: 80,
              content: 'Hello PPTX',
              fillColor: 'transparent',
              textColor: '#000000',
              fontSize: 28,
              bold: true,
            },
          ],
        },
      ],
    };
    const res = await slidesToPptxBytes(deck);
    expect(res.ok).toBe(true);
    if (res.ok) {
      const zip = await JSZip.loadAsync(res.value);
      expect(zip.file('ppt/presentation.xml')).toBeTruthy();
      const slideXml = await zip.file('ppt/slides/slide1.xml')?.async('string');
      expect(slideXml).toContain('Hello PPTX');
    }
  });

  it('evaluates =SPARKLINE(A1:A3) and exports Sheets to Markdown table', () => {
    const doc: SheetDocument = {
      id: 'sh-1',
      title: 'Metrics',
      rowCount: 4,
      colCount: 2,
      updatedAt: Date.now(),
      cells: {
        A1: { raw: '10' },
        A2: { raw: '25' },
        A3: { raw: '18' },
        B1: { raw: '=SPARKLINE(A1:A3)' },
      },
    };
    const disp = evaluateCellDisplay('B1', doc.cells);
    expect(parseSparklineMarker(disp)).toEqual([10, 25, 18]);

    const md = sheetsToMarkdownTable(doc);
    expect(md).toContain('| 10 |');
    expect(md).toContain('| --- | --- |');
  });

  it('renders Gantt and Class diagrams to SVG', () => {
    const gantt = renderDiagramToSvg('gantt', 'Design : 0, 4\nBuild : 3, 5', 'dark');
    expect(gantt).toContain('Design');
    expect(gantt).toContain('fill="#0F172A"');

    const cls = renderDiagramToSvg('class', 'class User { id; email }\nUser -> Order : places');
    expect(cls).toContain('User');
    expect(cls).toContain('email');
    expect(cls).toContain('places');

    const st = renderDiagramToSvg('state', '[*] -> Idle : boot\nIdle -> Running : start');
    expect(st).toContain('<circle');
    expect(st).toContain('Idle');
    expect(st).toContain('Running');
    expect(st).toContain('start');
  });
});
