import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { buildDocxFromHtml, buildDocxFromText, parseDocxToHtml } from '../src/engines/docxEngine';
import { buildEpubFromChapters, imagesToEpub, parseEpub } from '../src/engines/epubEngine';

const TINY_PNG_BYTES: Uint8Array = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
  0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
  0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

describe('epubEngine', () => {
  it('builds a valid EPUB and parses title, author, and chapters back', async () => {
    const built = await buildEpubFromChapters('Local Book', 'Samad', [
      { id: 'ch1', title: 'Chapter One', htmlContent: '<p>First chapter body.</p>' },
      { id: 'ch2', title: 'Chapter Two', htmlContent: '<p>Second chapter body.</p>' },
    ]);
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    const parsed = await parseEpub(built.value);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.value.title).toBe('Local Book');
    expect(parsed.value.author).toBe('Samad');
    expect(parsed.value.chapters.length).toBe(2);
    expect(parsed.value.chapters[0]?.htmlContent).toContain('First chapter body.');
  });

  it('converts images into a readable EPUB archive', async () => {
    const epub = await imagesToEpub('Comic Issue 1', 'FilemanDAL', [
      { name: 'page1.png', mimeType: 'image/png', bytes: TINY_PNG_BYTES },
      { name: 'page2.png', mimeType: 'image/png', bytes: TINY_PNG_BYTES },
    ]);
    expect(epub.ok).toBe(true);
    if (!epub.ok) return;

    const parsed = await parseEpub(epub.value);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.chapters.length).toBe(2);
    expect(parsed.value.chapters[0]?.htmlContent).toContain('data:image/png;base64,');
  });
});

describe('docxEngine', () => {
  it('builds a real DOCX from HTML and parses it back via mammoth', async () => {
    const built = await buildDocxFromHtml('Spec Doc', '<h1>Overview</h1><p>Local-first workspace.</p>');
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    const parsed = await parseDocxToHtml(built.value);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.value.plainText).toContain('Spec Doc');
    expect(parsed.value.plainText).toContain('Overview');
    expect(parsed.value.plainText).toContain('Local-first workspace.');
  });

  it('builds a DOCX from plain paragraphs', async () => {
    const built = await buildDocxFromText('Notes', ['Line one', 'Line two']);
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    const parsed = await parseDocxToHtml(built.value);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.plainText).toContain('Line two');
  });

  it('preserves tables and inline formatting in high-fidelity DOCX export', async () => {
    const html: string =
      '<p style="text-align:center"><span style="color:#1267ac"><strong>Bold</strong></span> and <em>Italic</em></p><table><tbody><tr><td>Cell A</td><td>Cell B</td></tr></tbody></table>';
    const built = await buildDocxFromHtml('Table Doc', html);
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    const parsed = await parseDocxToHtml(built.value);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.html.toLowerCase()).toContain('color:#1267ac');
    expect(parsed.value.plainText).toContain('Bold');
    expect(parsed.value.plainText).toContain('Cell A');
    expect(parsed.value.plainText).toContain('Cell B');
  });

  it('preserves ordered and bulleted lists as semantic ol/ul elements on DOCX import', async () => {
    const html: string =
      '<ol><li>First item</li><li>Second item</li></ol><ul><li>Bullet A</li><li>Bullet B</li></ul>';
    const built = await buildDocxFromHtml('List Doc', html);
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    const parsed = await parseDocxToHtml(built.value);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.html).toContain('<ol><li>First item</li><li>Second item</li></ol>');
    expect(parsed.value.html).toContain('<ul><li>Bullet A</li><li>Bullet B</li></ul>');
  });

  it('preserves nested numbering, bullets and inline breaks in a Word round trip', async (): Promise<void> => {
    const list: string = '<ol><li>Parent<ul><li>Child<ol><li>A<br />B</li></ol></li></ul></li><li>Next</li></ol>';
    const built = await buildDocxFromHtml('Outline', list);
    if (!built.ok) throw new Error(built.error.message);
    const parsed = await parseDocxToHtml(built.value);
    if (!parsed.ok) throw new Error(parsed.error.message);
    expect(parsed.value.html.replaceAll('<br>', '<br />')).toContain(list);
  });

  it.each(['.', ')', ''])('normalizes consecutive DOCX markers with suffix %j and split runs', async (suffix: string) => {
    const zip = new JSZip();
    zip.file(
      'word/document.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          <w:p><w:r><w:t>1${suffix}</w:t></w:r><w:r><w:tab/></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>Alpha</w:t></w:r></w:p>
          <w:p><w:r><w:t>2${suffix}</w:t><w:tab/><w:t>Beta</w:t></w:r></w:p>
        </w:body>
      </w:document>`,
    );
    const bytes: Uint8Array = await zip.generateAsync({ type: 'uint8array' });
    const parsed = await parseDocxToHtml(bytes);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.html).toContain('<ol><li><strong>Alpha</strong></li><li>Beta</li></ol>');
  });
});
