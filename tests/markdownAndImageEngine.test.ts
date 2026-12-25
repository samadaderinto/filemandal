import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { calculateCropRect, zipNamedFiles } from '../src/engines/imageEngine';
import {
  DOC_TEMPLATES,
  extractHeadingsFromHtml,
  htmlToMarkdown,
  markdownToHtml,
} from '../src/engines/markdownEngine';

describe('markdownEngine', () => {
  it('provides non-empty built-in templates', () => {
    expect(DOC_TEMPLATES.length).toBeGreaterThanOrEqual(4);
    for (const tpl of DOC_TEMPLATES) {
      expect(tpl.title.length).toBeGreaterThan(0);
      expect(tpl.htmlContent.length).toBeGreaterThan(0);
    }
  });

  it('extracts H1-H3 headings for document outline', () => {
    const html: string = '<h1>Intro</h1><p>Body</p><h2>Details</h2><h3>Sub</h3>';
    const headings = extractHeadingsFromHtml(html);
    expect(headings).toEqual([
      { id: 'heading-0', level: 1, text: 'Intro' },
      { id: 'heading-1', level: 2, text: 'Details' },
      { id: 'heading-2', level: 3, text: 'Sub' },
    ]);
  });

  it('round-trips Markdown <-> HTML cleanly', () => {
    const md: string = '# Title\n\nHello **world**\n\n- Item A\n- Item B';
    const html: string = markdownToHtml(md);
    expect(html).toContain('<h1>Title</h1>');
    expect(html).toContain('<strong>world</strong>');
    expect(html).toContain('<li>Item A</li>');

    const backToMd: string = htmlToMarkdown(html);
    expect(backToMd).toContain('# Title');
    expect(backToMd).toContain('**world**');
    expect(backToMd).toContain('- Item A');
  });
});

describe('imageEngine zipNamedFiles', () => {
  it('creates a valid ZIP archive containing all named files', async () => {
    const res = await zipNamedFiles([
      { name: 'slide-1.png', bytes: new Uint8Array([1, 2, 3]) },
      { name: 'slide-2.png', bytes: new Uint8Array([4, 5, 6]) },
    ]);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const loaded = await JSZip.loadAsync(res.value);
    expect(Object.keys(loaded.files)).toContain('slide-1.png');
    expect(Object.keys(loaded.files)).toContain('slide-2.png');
  });

  it('calculates exact pixel crop rectangles and rejects invalid percentages', () => {
    const valid = calculateCropRect(1000, 800, {
      topPct: 10,
      rightPct: 20,
      bottomPct: 10,
      leftPct: 10,
    });
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.value).toEqual({ sx: 100, sy: 80, sw: 700, sh: 640 });
    }

    const invalid = calculateCropRect(1000, 800, {
      topPct: 50,
      rightPct: 0,
      bottomPct: 50,
      leftPct: 0,
    });
    expect(invalid.ok).toBe(false);
  });
});
