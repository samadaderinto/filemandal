import JSZip from 'jszip';
import { createAppError, err, ok, type Result, toAppError } from '../shared/result';

export interface EpubChapter {
  readonly id: string;
  readonly title: string;
  readonly htmlContent: string;
}

export interface ParsedEpubBook {
  readonly title: string;
  readonly author: string;
  readonly chapters: ReadonlyArray<EpubChapter>;
}

export interface EpubImageInput {
  readonly name: string;
  readonly mimeType: 'image/png' | 'image/jpeg';
  readonly bytes: Uint8Array;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export async function buildEpubFromChapters(
  title: string,
  author: string,
  chapters: ReadonlyArray<EpubChapter>,
): Promise<Result<Uint8Array>> {
  if (chapters.length === 0) {
    return err(createAppError('INVALID_INPUT', 'EPUB requires at least one chapter.'));
  }

  try {
    const zip: JSZip = new JSZip();
    zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });

    zip.file(
      'META-INF/container.xml',
      `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`,
    );

    const manifestItems: string[] = [];
    const spineItems: string[] = [];
    const navPoints: string[] = [];

    chapters.forEach((chapter: EpubChapter, index: number) => {
      const fileName: string = `chapter-${index + 1}.xhtml`;
      const itemId: string = `chap${index + 1}`;

      manifestItems.push(
        `<item id="${itemId}" href="${fileName}" media-type="application/xhtml+xml"/>`,
      );
      spineItems.push(`<itemref idref="${itemId}"/>`);
      navPoints.push(
        `<navPoint id="navPoint-${index + 1}" playOrder="${index + 1}">
          <navLabel><text>${escapeXml(chapter.title)}</text></navLabel>
          <content src="${fileName}"/>
        </navPoint>`,
      );

      zip.file(
        `OEBPS/${fileName}`,
        `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head>
  <title>${escapeXml(chapter.title)}</title>
  <style>body { font-family: Georgia, serif; line-height: 1.65; padding: 1.5rem; }</style>
</head>
<body>
  <h1>${escapeXml(chapter.title)}</h1>
  ${chapter.htmlContent}
</body>
</html>`,
      );
    });

    const bookId: string = `filemandal-${Date.now()}`;
    zip.file(
      'OEBPS/toc.ncx',
      `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="${bookId}"/>
  </head>
  <docTitle><text>${escapeXml(title)}</text></docTitle>
  <navMap>
    ${navPoints.join('\n    ')}
  </navMap>
</ncx>`,
    );

    zip.file(
      'OEBPS/content.opf',
      `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="BookId" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>${escapeXml(title)}</dc:title>
    <dc:creator>${escapeXml(author)}</dc:creator>
    <dc:language>en</dc:language>
    <dc:identifier id="BookId">${bookId}</dc:identifier>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    ${manifestItems.join('\n    ')}
  </manifest>
  <spine toc="ncx">
    ${spineItems.join('\n    ')}
  </spine>
</package>`,
    );

    const output: Uint8Array = await zip.generateAsync({ type: 'uint8array' });
    return ok(output);
  } catch (error: unknown) {
    return err(toAppError(error, 'CONVERSION_FAILED', 'Failed to build EPUB archive.'));
  }
}

export async function imagesToEpub(
  title: string,
  author: string,
  images: ReadonlyArray<EpubImageInput>,
): Promise<Result<Uint8Array>> {
  if (images.length === 0) {
    return err(createAppError('INVALID_INPUT', 'Select at least one image to convert to EPUB.'));
  }

  try {
    const zip: JSZip = new JSZip();
    zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
    zip.file(
      'META-INF/container.xml',
      `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`,
    );

    const manifestItems: string[] = [];
    const spineItems: string[] = [];

    images.forEach((img: EpubImageInput, index: number) => {
      const ext: string = img.mimeType === 'image/png' ? 'png' : 'jpg';
      const imgFile: string = `images/img-${index + 1}.${ext}`;
      const pageFile: string = `page-${index + 1}.xhtml`;

      zip.file(`OEBPS/${imgFile}`, img.bytes);
      manifestItems.push(
        `<item id="img${index + 1}" href="${imgFile}" media-type="${img.mimeType}"/>`,
      );
      manifestItems.push(
        `<item id="page${index + 1}" href="${pageFile}" media-type="application/xhtml+xml"/>`,
      );
      spineItems.push(`<itemref idref="page${index + 1}"/>`);

      zip.file(
        `OEBPS/${pageFile}`,
        `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>${escapeXml(img.name)}</title></head>
<body style="margin:0;padding:0;text-align:center;">
  <img src="${imgFile}" alt="${escapeXml(img.name)}" style="max-width:100%;height:auto;"/>
</body>
</html>`,
      );
    });

    const bookId: string = `filemandal-img-${Date.now()}`;
    zip.file(
      'OEBPS/content.opf',
      `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="BookId" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>${escapeXml(title)}</dc:title>
    <dc:creator>${escapeXml(author)}</dc:creator>
    <dc:language>en</dc:language>
    <dc:identifier id="BookId">${bookId}</dc:identifier>
  </metadata>
  <manifest>
    ${manifestItems.join('\n    ')}
  </manifest>
  <spine>
    ${spineItems.join('\n    ')}
  </spine>
</package>`,
    );

    const output: Uint8Array = await zip.generateAsync({ type: 'uint8array' });
    return ok(output);
  } catch (error: unknown) {
    return err(toAppError(error, 'CONVERSION_FAILED', 'Failed to convert images to EPUB.'));
  }
}

export async function parseEpub(bytes: Uint8Array): Promise<Result<ParsedEpubBook>> {
  try {
    const zip: JSZip = await JSZip.loadAsync(bytes);
    const opfEntry = Object.values(zip.files).find((f: JSZip.JSZipObject) =>
      f.name.toLowerCase().endsWith('.opf'),
    );

    let title: string = 'Untitled EPUB';
    let author: string = 'Unknown Author';

    if (opfEntry) {
      const opfText: string = await opfEntry.async('text');
      const titleMatch: RegExpMatchArray | null = opfText.match(/<dc:title[^>]*>([^<]+)<\/dc:title>/i);
      const authorMatch: RegExpMatchArray | null = opfText.match(/<dc:creator[^>]*>([^<]+)<\/dc:creator>/i);
      if (titleMatch?.[1]) title = titleMatch[1].trim();
      if (authorMatch?.[1]) author = authorMatch[1].trim();
    }

    const htmlFiles: JSZip.JSZipObject[] = Object.values(zip.files)
      .filter((f: JSZip.JSZipObject) => {
        const lower: string = f.name.toLowerCase();
        return !f.dir && (lower.endsWith('.xhtml') || lower.endsWith('.html') || lower.endsWith('.htm'));
      })
      .sort((a: JSZip.JSZipObject, b: JSZip.JSZipObject) => a.name.localeCompare(b.name));

    if (htmlFiles.length === 0) {
      return err(createAppError('PARSE_FAILED', 'No readable chapters found in EPUB archive.'));
    }

    const imageMap = new Map<string, string>();
    for (const entry of Object.values(zip.files)) {
      if (entry.dir) continue;
      const lower: string = entry.name.toLowerCase();
      if (
        lower.endsWith('.png') ||
        lower.endsWith('.jpg') ||
        lower.endsWith('.jpeg') ||
        lower.endsWith('.webp') ||
        lower.endsWith('.gif')
      ) {
        const b64: string = await entry.async('base64');
        const mime: string = lower.endsWith('.png')
          ? 'image/png'
          : lower.endsWith('.webp')
            ? 'image/webp'
            : lower.endsWith('.gif')
              ? 'image/gif'
              : 'image/jpeg';
        const dataUrl: string = `data:${mime};base64,${b64}`;
        imageMap.set(entry.name, dataUrl);
        const baseName: string = entry.name.split('/').pop() ?? entry.name;
        imageMap.set(baseName, dataUrl);
      }
    }

    const chapters: EpubChapter[] = [];
    for (let i: number = 0; i < htmlFiles.length; i += 1) {
      const file: JSZip.JSZipObject | undefined = htmlFiles[i];
      if (!file) continue;
      const rawHtml: string = await file.async('text');
      const bodyMatch: RegExpMatchArray | null = rawHtml.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
      const titleTagMatch: RegExpMatchArray | null = rawHtml.match(/<title[^>]*>([^<]+)<\/title>/i);
      const dirPrefix: string = file.name.includes('/')
        ? file.name.slice(0, file.name.lastIndexOf('/') + 1)
        : '';
      const rawBody: string = bodyMatch?.[1]?.trim() ?? rawHtml;
      const resolvedBody: string = rawBody.replace(
        /<img([^>]*?)src=["']([^"']+)["']([^>]*?)>/gi,
        (full: string, before: string, srcVal: string, after: string): string => {
          const cleanSrc: string = srcVal.replace(/^\.\//, '');
          const resolved: string | undefined =
            imageMap.get(`${dirPrefix}${cleanSrc}`) ??
            imageMap.get(cleanSrc) ??
            imageMap.get(cleanSrc.split('/').pop() ?? '');
          return resolved ? `<img${before}src="${resolved}"${after}>` : full;
        },
      );

      chapters.push({
        id: `chapter-${i + 1}`,
        title: titleTagMatch?.[1]?.trim() || `Chapter ${i + 1}`,
        htmlContent: resolvedBody,
      });
    }

    return ok({ title, author, chapters });
  } catch (error: unknown) {
    return err(toAppError(error, 'PARSE_FAILED', 'Failed to parse EPUB file.'));
  }
}
