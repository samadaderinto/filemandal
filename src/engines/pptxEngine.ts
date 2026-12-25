import JSZip from 'jszip';
import { type SlideDeck, type SlideElement, type SlideItem } from '../shared/models';
import { err, ok, type Result, toAppError } from '../shared/result';

function escapeXmlPptx(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function pxToEmu(px: number): number {
  return Math.round(px * 9525);
}

function buildSlideXml(slide: SlideItem): string {
  const shapesXml: string[] = slide.elements.map((el: SlideElement, idx: number) => {
    const id = idx + 2;
    const x = pxToEmu(el.x);
    const y = pxToEmu(el.y);
    const w = pxToEmu(Math.max(20, el.width));
    const h = pxToEmu(Math.max(20, el.height));
    const textLines = el.content
      .split('\n')
      .map(
        (line) =>
          `<a:p><a:r><a:rPr sz="${Math.round((el.fontSize || 18) * 100)}"${el.bold ? ' b="1"' : ''}${el.italic ? ' i="1"' : ''}/><a:t>${escapeXmlPptx(line)}</a:t></a:r></a:p>`,
      )
      .join('');
    return `<p:sp>
      <p:nvSpPr><p:cNvPr id="${id}" name="Shape ${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
      <p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
      <p:txBody><a:bodyPr/><a:lstStyle/>${textLines || '<a:p/>'}</p:txBody>
    </p:sp>`;
  });

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/>
      ${shapesXml.join('\n      ')}
    </p:spTree>
  </p:cSld>
</p:sld>`;
}

export async function slidesToPptxBytes(deck: SlideDeck): Promise<Result<Uint8Array>> {
  try {
    const zip = new JSZip();
    const slideOverrides = deck.slides
      .map(
        (_s, idx) =>
          `<Override PartName="/ppt/slides/slide${idx + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`,
      )
      .join('\n  ');

    zip.file(
      '[Content_Types].xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  ${slideOverrides}
</Types>`,
    );

    zip.file(
      '_rels/.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`,
    );

    zip.file(
      'ppt/_rels/presentation.xml.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${deck.slides.map((_s, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i + 1}.xml"/>`).join('\n  ')}
</Relationships>`,
    );

    zip.file(
      'ppt/presentation.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldIdLst>
    ${deck.slides.map((_s, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`).join('\n    ')}
  </p:sldIdLst>
  <p:sldSz cx="9144000" cy="5143500" type="screen16x9"/>
  <p:notesSz cx="6858000" cy="9144000"/>
</p:presentation>`,
    );

    deck.slides.forEach((slide, idx) => {
      zip.file(`ppt/slides/slide${idx + 1}.xml`, buildSlideXml(slide));
    });

    const bytes = await zip.generateAsync({ type: 'uint8array' });
    return ok(bytes);
  } catch (error: unknown) {
    return err(toAppError(error, 'CONVERSION_FAILED', 'Failed to export PPTX presentation.'));
  }
}
