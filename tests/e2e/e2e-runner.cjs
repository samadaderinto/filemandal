const JSZip = require('jszip');
const { app, BrowserWindow, dialog, Menu } = require('electron');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { PDFDocument, PDFArray, PDFName, PDFNumber, PDFRawStream, StandardFonts, decodePDFRawStream } = require('pdf-lib');

const tmpHome = require('node:fs').mkdtempSync(path.join(os.tmpdir(), 'filemandal-e2e-'));
app.setPath('home', tmpHome);
app.setPath('userData', path.join(tmpHome, 'profile'));
delete process.env.VITE_DEV_SERVER_URL;
delete process.env.NODE_ENV;
require('../../dist-electron/electron/main.js');

async function run() {
  const fixturePath = path.join(tmpHome, 'sample.pdf');
  const readerPath = path.join(tmpHome, 'reader.pdf');
  const otherReaderPath = path.join(tmpHome, 'other', 'reader.pdf');
  let readerOpenCount = 0;
  const savedPath = path.join(tmpHome, 'edited.pdf');
  const backupPath = path.join(tmpHome, 'backup.zip');
  const pdf = await PDFDocument.create();
  const sourceFont = await pdf.embedFont(StandardFonts.TimesRomanBoldItalic);
  const firstPage = pdf.addPage([500, 700]);
  firstPage.node.set(PDFName.of('UserUnit'), PDFNumber.of(2));
  firstPage.drawText('Imported PDF text', { x: 50, y: 640, size: 31, font: sourceFont });
  pdf.addPage([500, 700]).drawText('Second page', { x: 50, y: 640 });
  await fs.writeFile(fixturePath, await pdf.save());
  const objectivesPath = path.join(tmpHome, 'Objectives.docx');
  const word = new JSZip();
  word.file('word/document.xml', '<w:document xmlns:w="urn:test"><w:body><w:p><w:r><w:t>1 Measure extent</w:t></w:r></w:p><w:p><w:r><w:rPr><w:color w:val="1267AC"/></w:rPr><w:t>2 Identify</w:t><w:br/><w:t>tools</w:t></w:r></w:p></w:body></w:document>');
  await fs.writeFile(objectivesPath, await word.generateAsync({ type: 'nodebuffer' }));
  const readerPdf = await PDFDocument.create();
  for (let page = 1; page <= 32; page++) readerPdf.addPage([500, 700]).drawText('Reader page ' + page);
  const readerBytes = await readerPdf.save();
  await fs.writeFile(readerPath, readerBytes);
  await fs.mkdir(path.dirname(otherReaderPath));
  await fs.writeFile(otherReaderPath, readerBytes);
  dialog.showOpenDialog = async (options) => ({
    canceled: false,
    filePaths: [options.filters?.some((filter) => filter.extensions.includes('docx') && filter.extensions.includes('rtf')) ? objectivesPath : options.filters?.some((filter) => filter.extensions.includes('epub')) ? [readerPath, otherReaderPath, readerPath][readerOpenCount++ % 3] : fixturePath],
  });
  dialog.showSaveDialog = async (options) => ({ canceled: false, filePath: options.defaultPath.endsWith('.zip') ? backupPath : options.defaultPath.endsWith('.docx') ? path.join(tmpHome, 'export.docx') : savedPath });
  try {
    await verifyApp(fixturePath);
    const exported = await JSZip.loadAsync(await fs.readFile(path.join(tmpHome, 'export.docx')));
    if (!/w:color w:val="1267ac"/i.test(await exported.file('word/document.xml').async('string'))) throw new Error('DOCX export lost text color');
    const backup = await JSZip.loadAsync(await fs.readFile(backupPath));
    if (!(await backup.file('thumbnail.pdf')?.async('nodebuffer'))?.equals(await fs.readFile(fixturePath))) {
      throw new Error('Workspace backup lost the original PDF bytes.');
    }
    if (await backup.file('restore-check.md')?.async('string') !== '# Original') throw new Error('Workspace backup lost the text file.');
    const edited = await PDFDocument.load(await fs.readFile(savedPath));
    if (edited.getPageCount() !== 2) throw new Error('Inline text export changed the page count.');
    const contents = edited.getPage(0).node.Contents();
    if (!(contents instanceof PDFArray)) throw new Error('Edited PDF has no content streams.');
    const streams = contents.asArray().map((reference) => edited.context.lookup(reference))
      .filter((stream) => stream instanceof PDFRawStream)
      .map((stream) => new TextDecoder().decode(decodePDFRawStream(stream).decode())).join(' ');
    if (!/\/Times-BoldItalic[^\s]* 31 Tf/.test(streams)) throw new Error('Saved PDF changed the original font or size.');
    const hex = (value) => Buffer.from(value, 'ascii').toString('hex').toUpperCase();
    if (!streams.includes(hex('Edited inline')) || !streams.includes(hex('Revised PDF text')) || streams.includes(hex('Imported PDF text')) ||
      streams.includes(hex('First draft'))) throw new Error('Saved PDF did not contain exactly the edited text and original content.');
  } finally {
    await fs.rm(tmpHome, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

async function verifyApp(fixturePath) {
  const win = BrowserWindow.getAllWindows()[0];
  if (!win) throw new Error('The application did not open its main window.');
  // Keep native scroll events and animation frames running when the test window is covered.
  win.webContents.setBackgroundThrottling(false);
  if (win.webContents.isLoadingMainFrame()) {
    await new Promise((resolve, reject) => {
      win.webContents.once('did-finish-load', resolve);
      win.webContents.once('did-fail-load', (_event, code, description) => reject(new Error(`${code}: ${description}`)));
    });
  }

  const photo = await fs.readFile(path.join(__dirname, '../fixtures/photo.heic'));
  const previewSize = await win.webContents.executeJavaScript(`(async () => {
    const bytes = Uint8Array.from(atob('${photo.toString('base64')}'), c => c.charCodeAt(0));
    const result = await window.filemanApi.decodeHeic(bytes);
    if (!result.ok) throw new Error(result.error.message);
    const image = await createImageBitmap(new Blob([result.value], { type: 'image/png' }));
    return [image.width, image.height];
  })()`);
  if (previewSize.join('x') !== '32x32') throw new Error('Incorrect HEIC dimensions');
  const result = await win.webContents.executeJavaScript(String.raw`
    (async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      await sleep(400);
      const visibleAll = (selector) => Array.from(document.querySelectorAll(selector))
        .filter((element) => !element.closest('[data-workspace-tab][hidden]'));
      const visibleOne = (selector) => visibleAll(selector)[0] ?? null;
      const errors = [];
      const startup = await window.filemanApi.organizerGetStatus();
      if (!startup.ok || startup.value.isRunning || startup.value.config.alwaysOn ||
          startup.value.config.keepRunningInBackground || startup.value.config.launchAtLogin) {
        errors.push('Organizer should stay paused on first launch');
      }
      const rootText = document.getElementById('root')?.innerText || '';
      if (!rootText.includes('Home')) errors.push('Home nav not rendered');

      // Test Dark / Light mode toggle
      const themeBtn = Array.from(visibleAll('button')).find((b) =>
        /Light Mode|Dark Mode/i.test(b.textContent || '')
      );
      if (!themeBtn) {
        errors.push('Theme toggle button missing');
      } else {
        const wasDark = document.documentElement.classList.contains('dark');
        themeBtn.click();
        await sleep(100);
        if (document.documentElement.classList.contains('dark') === wasDark) {
          errors.push('Theme class did not toggle');
        }
        themeBtn.click();
        await sleep(100);
      }

      // Navigate across all workspaces
      const sections = ['Docs', 'Sheets', 'Slides', 'Whiteboard', 'Notes', 'Kanban', 'Diagrams', 'Calendar', 'PDF Studio', 'Reader', 'Converter', 'Organizer', 'Home'];
      for (const label of sections) {
        const btn = Array.from(visibleAll('nav button')).find((b) =>
          (b.textContent || '').trim() === label
        );
        if (!btn) {
          errors.push('Missing nav button: ' + label);
          continue;
        }
        btn.click();
        await sleep(120);
      }

      const navigate = async (label) => {
        Array.from(visibleAll('nav button')).find((button) => button.textContent.trim() === label).click();
        await sleep(150);
      };
      const setField = (field, value) => {
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, value);
        if (field instanceof HTMLTextAreaElement) field.setSelectionRange(value.length, value.length);
        field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
      };
      await navigate('Notes');
      const note = visibleOne('[aria-label="Note content"]');
      note.focus();
      setField(note, '/task');
      await sleep(50);
      note.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await sleep(1000);
      const all = await window.filemanApi.listWorkspaceFiles();
      const notePath = all.ok && all.value.find((entry) => entry.kind === 'note')?.path;
      const savedNote = notePath && await window.filemanApi.readWorkspaceTextFile(notePath);
      if (!savedNote?.ok || JSON.parse(savedNote.value).notes[0].content !== '- [ ] ') errors.push('Slash command result was not saved');

      await navigate('Diagrams');
      const direction = visibleOne('[aria-label="Flowchart direction"]');
      setField(direction, 'LR');
      await sleep(1000);
      const diagrams = await window.filemanApi.listWorkspaceFiles();
      const diagramPath = diagrams.ok && diagrams.value.find((entry) => entry.kind === 'diagram')?.path;
      const savedDiagram = diagramPath && await window.filemanApi.readWorkspaceTextFile(diagramPath);
      if (!savedDiagram?.ok || !JSON.parse(savedDiagram.value).code.startsWith('flowchart LR')) errors.push('Flowchart direction was not saved');

      const clickButton = (label) => {
        const button = Array.from(visibleAll('button')).find((candidate) =>
          candidate.textContent.trim().toLowerCase() === label.toLowerCase() || candidate.getAttribute('aria-label') === label
        );
        if (!button) throw new Error('Button missing: ' + label);
        button.click();
      };
      const waitUntil = async (find, label, timeout = 5000) => {
        const deadline = Date.now() + timeout;
        while (Date.now() < deadline) {
          const value = find();
          if (value) return value;
          await sleep(80);
        }
        throw new Error('Timed out waiting for: ' + label);
      };

      for (const [workspace, panel, toggle] of [
        ['Notes', 'notes sidebar', 'Toggle notes sidebar'],
        ['Whiteboard', 'whiteboard sidebar', 'Toggle whiteboard sidebar'],
        ['Diagrams', 'syntax sidebar', 'Toggle syntax sidebar'],
        ['Sheets', 'workbook history', 'History'],
        ['Slides', 'deck history', 'History'],
      ]) {
        await navigate(workspace);
        const selector = '[aria-label="Close ' + panel + '"]';
        if (!visibleOne(selector)) clickButton(toggle);
        await waitUntil(() => visibleOne(selector), panel + ' opens');
        clickButton('Close ' + panel);
        await waitUntil(() => !visibleOne(selector), panel + ' closes');
        const reopen = visibleOne('button[aria-label="' + toggle + '"]');
        if (toggle !== 'History' && (!reopen?.textContent.trim() || reopen.getAttribute('aria-expanded') !== 'false')) {
          throw new Error('Missing labeled reopen control for ' + panel);
        }
        clickButton(toggle);
        await waitUntil(() => visibleOne(selector), panel + ' reopens');
        if (workspace === 'Whiteboard') {
          const canvas = visibleOne('canvas[aria-label="Whiteboard canvas"]');
          canvas.dispatchEvent(new WheelEvent('wheel', { deltaX: 80, deltaY: 40, cancelable: true }));
          await waitUntil(() => Number(canvas.dataset.panX) === -80, 'whiteboard scroll');
          const rect = canvas.getBoundingClientRect();
          const point = (type, x) => canvas.dispatchEvent(new PointerEvent(type, {
            bubbles: true, pointerId: 7, clientX: x, clientY: rect.top + rect.height / 2,
            buttons: type === 'pointerup' ? 0 : 1
          }));
          point('pointerdown', rect.left + rect.width / 2);
          point('pointermove', rect.right - 2);
          await waitUntil(() => Number(canvas.dataset.panX) < -150, 'stationary edge drag scrolls');
          point('pointerup', rect.right - 2);
          await new Promise(resolve => setTimeout(resolve, 60));
          const stopped = canvas.dataset.panX;
          await new Promise(resolve => setTimeout(resolve, 120));
          if (canvas.dataset.panX !== stopped) throw new Error('Board kept scrolling after drop');
        }
        if (toggle === 'History') clickButton('Close ' + panel);
      }

      await navigate('Docs');
      const editor = visibleOne('.tiptap.ProseMirror');
      clickButton('Close document sidebar');
      await waitUntil(() => !visibleOne('[aria-label="Close document sidebar"]'), 'Docs sidebar closes');
      clickButton('Toggle Outline');
      await waitUntil(() => visibleOne('[aria-label="Close document sidebar"]'), 'Docs sidebar reopens');
      if (visibleOne('.tiptap.ProseMirror') !== editor) throw new Error('Toggling the Docs sidebar replaced the editor');
      editor.focus();
      const docsClipboard = new DataTransfer();
      docsClipboard.setData('text/plain', 'Bold Docs clipboard');
      docsClipboard.setData('text/html', '<p><strong>Bold Docs clipboard</strong></p>');
      editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData: docsClipboard, bubbles: true, cancelable: true }));
      if (editor.querySelector('strong')?.textContent !== 'Bold Docs clipboard') {
        errors.push('Docs dropped bold formatting from rich clipboard content');
      }
      document.execCommand('selectAll');
      document.execCommand('insertText', false, 'Text before the break');
      await sleep(150);
      clickButton('Insert Page Break');
      await sleep(120);
      document.execCommand('insertText', false, 'Text on the next page');
      await sleep(100);
      const pageBreak = editor.querySelector('hr[data-page-break="true"]');
      const nextParagraph = pageBreak?.nextElementSibling;
      const secondPageTop = editor.getBoundingClientRect().top + 1147;
      if (nextParagraph?.textContent !== 'Text on the next page' ||
        Math.abs(nextParagraph.getBoundingClientRect().top - secondPageTop) > 3) {
        errors.push('Docs page break layout mismatch: ' + JSON.stringify({
          nextText: nextParagraph?.textContent,
          offset: nextParagraph?.getBoundingClientRect().top - editor.getBoundingClientRect().top,
          before: pageBreak?.previousElementSibling?.textContent,
          marker: pageBreak?.outerHTML,
        }));
      }
      const fragment = editor.innerHTML.replace(/<hr[^>]*data-page-break[^>]*>/, '<hr data-page-break="true">');
      const pdf = await window.filemanApi.exportHtmlToPdf('<style>hr[data-page-break]{break-after:page;border:0;height:0}</style>' + fragment, 'A4');
      const pdfSource = pdf.ok && new TextDecoder().decode(pdf.value);
      if (!pdfSource || !/[/]Count 2\b/.test(pdfSource)) errors.push('Chromium PDF export did not contain two pages');

      editor.focus();
      document.execCommand('insertHTML', false, Array.from({ length: 48 }, (_, index) => '<p>Paragraph ' + index + '</p>').join(''));
      await sleep(200);
      const automaticGap = editor.querySelector('.doc-flow-gap');
      const automaticTop = automaticGap?.nextElementSibling?.getBoundingClientRect().top;
      const relativeTop = automaticTop - editor.getBoundingClientRect().top;
      if (!automaticGap || Math.abs(relativeTop / 1147 - Math.round(relativeTop / 1147)) > 0.003) {
        errors.push('Docs did not move an overflowing paragraph past the next page margin');
      }

      const docFixture = (id, title) => JSON.stringify({ id, title, htmlContent: '<p>' + title + '</p>', embeddedMedia: [], updatedAt: 1 });
      await window.filemanApi.writeWorkspaceTextFile('font-first.fmdoc.json', docFixture('font-first', 'Typography First'));
      await window.filemanApi.writeWorkspaceTextFile('font-second.fmdoc.json', docFixture('font-second', 'Typography Second'));
      await navigate('Home');
      const fontFirst = await waitUntil(() => visibleOne('[aria-label="Open Typography First"]'), 'first typography document');
      fontFirst.click();
      await waitUntil(() => visibleOne('.tiptap.ProseMirror')?.textContent === 'Typography First', 'loaded first document');
      clickButton('Font family');
      await sleep(80);
      clickButton('Georgia');
      await sleep(80);
      clickButton('Increase font size');
      await sleep(1100);
      const savedFont = await window.filemanApi.readWorkspaceTextFile('font-first.fmdoc.json');
      if (!savedFont.ok || JSON.parse(savedFont.value).typography?.fontFamily !== 'Georgia, serif' ||
        JSON.parse(savedFont.value).typography?.fontSizePx !== 16) throw new Error('First document did not save typography');
      await navigate('Home');
      const fontSecond = await waitUntil(() => visibleOne('[aria-label="Open Typography Second"]'), 'second typography document');
      fontSecond.click();
      await waitUntil(() => visibleOne('.tiptap.ProseMirror')?.textContent === 'Typography Second', 'loaded second document');
      if (getComputedStyle(visibleOne('.tiptap.ProseMirror')).fontFamily.includes('Georgia')) {
        throw new Error('Second document inherited the first document font');
      }

      const secondEditor = visibleOne('.tiptap.ProseMirror');
      secondEditor.focus();
      document.execCommand('insertText', false, 'In-memory draft ');
      await sleep(100);
      await navigate('Home');
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', metaKey: true }));
      await navigate('Docs');
      if (visibleOne('.tiptap.ProseMirror') !== secondEditor || !secondEditor.textContent.includes('In-memory draft')) {
        throw new Error('Docs lost its mounted editor when switching workspaces');
      }
      await navigate('Sheets');
      const sheetCell = (ref) => visibleOne('[aria-label="Cell ' + ref + '"]');
      setField(sheetCell('A1'), 'Header');
      setField(sheetCell('A2'), 'Duplicate');
      setField(sheetCell('A3'), 'Duplicate');
      setField(sheetCell('B3'), 'Remove me');
      setField(sheetCell('A4'), 'Unique');
      setField(sheetCell('B4'), 'Keep me');
      sheetCell('A2').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      clickButton('Remove duplicates');
      await sleep(100);
      if (sheetCell('A3').value !== 'Unique' || sheetCell('B3').value !== 'Keep me' || sheetCell('A4').value !== '') {
        errors.push('Sheets did not preserve and compact the correct rows');
      }

      const copySource = sheetCell('C1');
      setField(copySource, 'Bold clipboard text');
      copySource.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      copySource.focus();
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      await sleep(100);
      clickButton('Bold cell');
      await sleep(80);
      copySource.focus();
      copySource.setSelectionRange(0, copySource.value.length);
      const cellClipboard = new DataTransfer();
      copySource.dispatchEvent(new ClipboardEvent('copy', { clipboardData: cellClipboard, bubbles: true, cancelable: true }));
      const copyTarget = sheetCell('D1');
      copyTarget.focus();
      copyTarget.dispatchEvent(new ClipboardEvent('paste', { clipboardData: cellClipboard, bubbles: true, cancelable: true }));
      await sleep(100);
      if (copyTarget.value !== 'Bold clipboard text' || Number(getComputedStyle(copyTarget).fontWeight) < 700) {
        errors.push('Sheet clipboard dropped bold formatting: ' + cellClipboard.getData('text/html') + ' → ' + copyTarget.value + ' (' + getComputedStyle(copyTarget).fontWeight + ')');
      }

      const sortCell = (reference) => {
        const target = sheetCell(reference);
        target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        target.focus();
        document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      };
      sortCell('C3');
      await sleep(80);
      clickButton('Bold cell');
      await sleep(80);
      sortCell('A2');
      await sleep(80);
      clickButton('Freeze Row 1');
      await sleep(80);
      clickButton('Sort Z to A');
      await sleep(100);
      if (sheetCell('A2').value !== 'Unique' || Number(getComputedStyle(sheetCell('C2')).fontWeight) !== 700) {
        throw new Error('Sorting lost the formatting of a blank cell on the moved row');
      }
      await navigate('Kanban');
      clickButton('Add Card');
      await sleep(50);
      setField(visibleOne('[placeholder="Task title…"]'), 'Zebra');
      clickButton('Add Card');
      await sleep(75);
      setField(visibleAll('[placeholder="Task title…"]')[1], 'Alpha');
      setField(visibleOne('[aria-label="Sort cards in To Do"]'), 'title');
      await sleep(100);
      if (visibleOne('[placeholder="Task title…"]').value !== 'Alpha') errors.push('Kanban cards were not sorted');

      window.dispatchEvent(new Event('fileman:undo'));
      await waitUntil(() => visibleOne('[placeholder="Task title…"]').value === 'Zebra', 'Kanban undo sort');
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Z', metaKey: true, shiftKey: true, cancelable: true }));
      await waitUntil(() => visibleOne('[placeholder="Task title…"]').value === 'Alpha', 'Kanban redo sort');

      await navigate('Calendar');
      clickButton('Event');
      await sleep(70);
      setField(visibleOne('[placeholder="Event title…"]'), 'Standup');
      clickButton('Close agenda');
      await waitUntil(() => !visibleOne('[placeholder="Event title…"]'), 'agenda closed');
      clickButton('Show agenda');
      await waitUntil(() => visibleOne('[placeholder="Event title…"]')?.value === 'Standup', 'agenda draft restored');
      const repeat = Array.from(visibleAll('select')).find((select) => select.querySelector('option[value="daily"]'));
      setField(repeat, 'daily');
      await sleep(100);
      clickButton('Day');
      await sleep(100);
      clickButton('Next day');
      await sleep(100);
      if (visibleOne('[placeholder="Event title…"]')?.value !== 'Standup') errors.push('Recurring event did not appear on the next day');

      await navigate('Slides');
      clickButton('New Slide');
      await waitUntil(() => visibleOne('[data-slide-index="1"][aria-current="true"]'), 'second slide');
      const slideCanvas = visibleOne('[aria-label="Slide canvas"]');
      // Let the new slide paint before reversing the programmatic scroll.
      const afterPaint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      await afterPaint();
      await waitUntil(() => slideCanvas.scrollTop > 0, 'new slide scrolled into view');
      slideCanvas.scrollTop = 0;
      await waitUntil(() => visibleOne('[data-slide-index="0"][aria-current="true"]'), 'first slide after scrolling up');
      clickButton('Close slides sidebar');
      await afterPaint();
      slideCanvas.scrollTop = slideCanvas.scrollHeight;
      await waitUntil(() => visibleOne('[data-slide-index="1"][aria-current="true"]'), 'second slide after scrolling down');

      await navigate('PDF Studio');
      clickButton('Open PDF');
      const canvas = await waitUntil(() => {
        const element = visibleOne('[aria-label="PDF page 1 canvas"]');
        return element?.style.width && element;
      }, 'rendered PDF canvas');
      const pdfViewer = visibleOne('[aria-label="PDF canvas"]');
      const studioWidth = canvas.getBoundingClientRect().width;
      clickButton('Zoom in');
      await waitUntil(() => canvas.getBoundingClientRect().width > studioWidth, 'Studio immediately enlarges the page');
      clickButton('Zoom out');
      await waitUntil(() => canvas.getBoundingClientRect().width < studioWidth + 2, 'Studio zooms out');
      if (visibleOne('[aria-label="PDF tools"]')) errors.push('PDF tools should start collapsed');
      clickButton('Show PDF tools');
      await waitUntil(() => visibleOne('[aria-label="PDF tools"]'), 'PDF tools panel');
      const narrowWidth = pdfViewer.clientWidth;
      const cropButton = visibleAll('button').find((button) => button.textContent.trim() === 'Crop Margins');
      const marginField = cropButton.parentElement.querySelector('input[type="number"]');
      setField(marginField, '400');
      clickButton('Crop Margins');
      await waitUntil(() => document.body.innerText.includes('Crop margins are too large for page 1.'), 'invalid PDF crop shows an error');
      clickButton('Hide PDF tools');
      clickButton('Close pages sidebar');
      await waitUntil(() => pdfViewer.clientWidth > narrowWidth, 'expanded PDF viewport');
      setField(visibleOne('[aria-label="PDF fit"]'), 'page');
      await waitUntil(() => canvas.getBoundingClientRect().height < pdfViewer.clientHeight, 'PDF fitted inside the viewer');
      clickButton('Text');
      await sleep(100);
      await waitUntil(() => canvas.dataset.rasterScale && canvas.dataset.rasterScale ===
        pdfViewer.style.getPropertyValue('--pdf-display-scale'), 'text mode fit zoom bitmap has finished rendering');
      const viewer = canvas.closest('main');
      viewer.scrollTop = 80;
      const scrollBefore = viewer.scrollTop;
      const before = canvas.toDataURL();
      const bounds = canvas.getBoundingClientRect();
      canvas.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: bounds.left + 110, clientY: bounds.top + 200 }));
      const pdfInput = await waitUntil(() => visibleOne('[aria-label="PDF page text"]'), 'inline PDF editor');
      setField(pdfInput, 'First draft');
      pdfInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      const firstDraft = await waitUntil(() => visibleOne('[aria-label="Edit PDF text: First draft"]'), 'saved inline PDF text');
      firstDraft.click();
      const editInput = await waitUntil(() => visibleOne('[aria-label="PDF page text"]'), 'existing inline PDF text editor');
      setField(editInput, 'Edited inline');
      editInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await waitUntil(() => visibleOne('[aria-label="Edit PDF text: Edited inline"]'), 'updated PDF text');
      if (canvas !== visibleOne('[aria-label="PDF page 1 canvas"]') || canvas.toDataURL() !== before ||
        Math.abs(viewer.scrollTop - scrollBefore) > 1) errors.push('Inline editing changed canvas or scroll: ' + JSON.stringify({ replaced: canvas !== visibleOne('[aria-label="PDF page 1 canvas"]'), pixelsChanged: canvas.toDataURL() !== before, scrollBefore, scrollAfter: viewer.scrollTop }));
      clickButton('View');
      await sleep(100);
      const existingBounds = canvas.getBoundingClientRect();
      const originalSlice = Uint8Array.prototype.slice;
      let originalTextInput;
      try {
        Uint8Array.prototype.slice = function (...args) {
          if (this[0] === 37 && this[1] === 80 && this[2] === 68 && this[3] === 70 && this[4] === 45) {
            throw new RangeError('Array buffer allocation failed: double-click tried to copy the original PDF');
          }
          return originalSlice.apply(this, args);
        };
        canvas.dispatchEvent(new MouseEvent('dblclick', {
          bubbles: true, clientX: existingBounds.left + existingBounds.width * 0.13,
          clientY: existingBounds.top + existingBounds.height * 0.07,
        }));
        originalTextInput = await waitUntil(() => visibleOne('[aria-label="Edit existing PDF text"]'), 'PDF text editor without an extra PDF allocation');
      } finally {
        Uint8Array.prototype.slice = originalSlice;
      }
      if (originalTextInput.value !== 'Imported PDF text') throw new Error('Wrong PDF text hit');
      const originalAppearance = getComputedStyle(originalTextInput);
      if (!originalAppearance.fontFamily.includes('Times') || originalAppearance.fontWeight !== '700' ||
        originalAppearance.fontStyle !== 'italic' || Math.abs(parseFloat(originalAppearance.fontSize) - existingBounds.width * 31 / 500) > 1) {
        errors.push('Original text editor failed to retain the PDF typography: ' + originalAppearance.font);
      }
      setField(originalTextInput, 'Revised PDF text');
      originalTextInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await waitUntil(() => !visibleOne('[aria-label="Edit existing PDF text"]'), 'original PDF text rewrite');
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, cancelable: true }));
      await waitUntil(() => document.body.innerText.includes('Undid last PDF change.'), 'PDF keyboard undo');
      window.dispatchEvent(new Event('fileman:redo'));
      await waitUntil(() => document.body.innerText.includes('Redid PDF change.'), 'PDF menu redo');
      clickButton('Save PDF');
      await waitUntil(() => document.body.innerText.includes('Saved PDF to'), 'PDF export');

      await navigate('Home');
      await navigate('PDF Studio');
      if (visibleOne('[aria-label="PDF page 1 canvas"]') !== canvas) throw new Error('PDF Studio lost its open PDF on tab switch');
      clickButton('Toggle PDF thumbnails');
      await waitUntil(() => visibleOne('[aria-label="Go to page 2 thumbnail"]'), 'reopened PDF Pages sidebar');
      clickButton('Page 2');
      await waitUntil(() => {
        const page = visibleOne('[id="pdf-studio-page-2"]');
        return page?.innerText.includes('(Active)') && pdfViewer.scrollTop > 100 &&
          page.getBoundingClientRect().top < pdfViewer.getBoundingClientRect().bottom;
      }, 'page label scrolls the PDF viewer to page two').catch((error) => {
        const page = visibleOne('[id="pdf-studio-page-2"]');
        throw new Error(error.message + ' ' + JSON.stringify({
          scroll: pdfViewer.scrollTop, height: pdfViewer.clientHeight, scrollHeight: pdfViewer.scrollHeight,
          pageTop: page?.getBoundingClientRect().top, viewerBottom: pdfViewer.getBoundingClientRect().bottom,
          caption: page?.innerText,
        }));
      });
      clickButton('Go to page 1 thumbnail');
      await waitUntil(() => pdfViewer.scrollTop < 30 &&
        visibleOne('[id="pdf-studio-page-1"]')?.innerText.includes('(Active)'), 'thumbnail scrolls back to page one');
      await navigate('Reader');
      clickButton('Open EPUB / PDF');
      await waitUntil(() => document.body.innerText.includes('PDF · Page 1 of 32'), 'opened Reader PDF');
      const lastReaderPage = await waitUntil(() => {
        const page = visibleOne('[aria-label="Reader PDF page 6"]');
        return page?.style.width && page;
      }, 'Reader renders offscreen page six before scrolling');
      if (lastReaderPage.getBoundingClientRect().top < window.innerHeight) throw new Error('Reader preload test reached page six by scrolling');
      const readerWidth = lastReaderPage.getBoundingClientRect().width;
      const bitmapWidth = lastReaderPage.width;
      clickButton('Zoom in PDF');
      await waitUntil(() => lastReaderPage.getBoundingClientRect().width > readerWidth, 'Reader zooms offscreen pages immediately');
      clickButton('Zoom out PDF');
      await waitUntil(() => Math.abs(lastReaderPage.getBoundingClientRect().width - readerWidth) < 1, 'Reader restores original zoom');
      if (lastReaderPage.width !== bitmapWidth) throw new Error('Zoom replaced the Reader page bitmap');
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
      await waitUntil(() => document.body.innerText.includes('PDF · Page 2 of 32'), 'Reader page two');
      const readerMode = visibleOne('[aria-label="PDF view mode"]');
      readerMode.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      await sleep(100);
      if (!document.body.innerText.includes('PDF · Page 2 of 32')) throw new Error('Reader view selector arrow changed the page');
      await navigate('Home');
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
      await navigate('Reader');
      if (!document.body.innerText.includes('PDF · Page 2 of 32')) throw new Error('Reader lost its open PDF or page when switching tabs');

      const readerPageFour = await waitUntil(() => visibleOne('[aria-label="Reader PDF page 4"]')?.style.width &&
        visibleOne('[aria-label="Reader PDF page 4"]'), 'Reader page four rendered');
      const readerViewport = readerPageFour.closest('main');
      readerViewport.scrollTop += readerPageFour.getBoundingClientRect().top - readerViewport.getBoundingClientRect().top;
      await waitUntil(() => document.body.innerText.includes('PDF · Page 4 of 32') &&
        Object.keys(localStorage).some((key) => key.startsWith('filemandal:reader:pos:path:') &&
          key.endsWith('%2Freader.pdf') && localStorage.getItem(key) === '3'), 'manual scrolling updates and saves the reading position');
      const thumbnailOne = await waitUntil(() => {
        const thumbnail = visibleOne('canvas[data-reader-thumbnail="1"]');
        return thumbnail?.width > 0 && thumbnail;
      }, 'Reader renders the first visible thumbnail');
      const thumbnailThirtyOne = visibleOne('canvas[data-reader-thumbnail="31"]');
      await waitUntil(() => visibleAll('canvas[data-reader-thumbnail]').filter((canvas) => canvas.width > 0).length === 32, 'all Reader thumbnails render before scrolling');
      if (thumbnailOne.getBoundingClientRect().width > thumbnailOne.parentElement.clientWidth) throw new Error('Reader thumbnail overflows its container');
      thumbnailThirtyOne.scrollIntoView({ block: 'nearest' });
      clickButton('Page 31');
      await waitUntil(() => document.body.innerText.includes('PDF · Page 31 of 32'), 'Reader Pages sidebar lists pages past page thirty');
 
      clickButton('Open EPUB / PDF');
      await waitUntil(() => document.body.innerText.includes('PDF · Page 1 of 32'), 'same-named PDF starts at its own reading position');
      clickButton('Open EPUB / PDF');
      await waitUntil(() => document.body.innerText.includes('PDF · Page 31 of 32'), 'original same-named PDF restores its reading position');

      await navigate('Converter');
      Array.from(visibleAll('button')).find((button) => button.textContent.trim() === 'Text Transform').click();
      await sleep(100);
      const fields = visibleAll('textarea');
      setField(fields[0], 'Text É');
      await sleep(100);
      if (fields[1].value !== 'TEXT É') errors.push('Text Transform did not update its output');

      // Verify preload IPC round-trip
      const writeRes = await window.filemanApi.writeWorkspaceTextFile('e2e-check.txt', 'hello-e2e');
      if (!writeRes.ok) errors.push('IPC write failed');
      const blocked = await window.filemanApi.writeWorkspaceTextFile('e2e-check.txt', 'overwritten', 'create');
      if (blocked.ok) errors.push('Create-only write overwrote an existing file');
      const readRes = await window.filemanApi.readWorkspaceTextFile('e2e-check.txt');
      if (!readRes.ok || readRes.value !== 'hello-e2e') errors.push('IPC read mismatch');

      await window.filemanApi.writeWorkspaceTextFile('restore-check.md', '# Original');
      await window.filemanApi.writeWorkspaceTextFile('preview.fmcal.json', JSON.stringify({
        title: 'Preview Calendar', events: [{ title: 'Review visible in preview', date: '2031-12-25', startTime: '10:00' }],
      }));
      await window.filemanApi.writeWorkspaceTextFile('preview.fmsheet.json', JSON.stringify({
        title: 'Preview Sheet', cells: { A1: { raw: 'Sales column' }, A2: { raw: '4500' } },
      }));
      const fixture = await window.filemanApi.readAbsoluteFile(${JSON.stringify(fixturePath)});
      if (!fixture.ok) throw new Error(fixture.error.message);
      await window.filemanApi.writeWorkspaceBinaryFile('thumbnail.pdf', fixture.value.bytes);
      const pixel = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXsQAAAAASUVORK5CYII='), (character) => character.charCodeAt(0));
      await window.filemanApi.writeWorkspaceBinaryFile('thumbnail.png', pixel);

      await navigate('Home');
      visibleOne('input[webkitdirectory]').closest('details').open = true;
      const selection = new DataTransfer();
      selection.items.add(new File([fixture.value.bytes], 'Library.pdf', { type: 'application/pdf' }));
      const folder = visibleOne('input[webkitdirectory]');
      folder.files = selection.files;
      folder.dispatchEvent(new Event('change', { bubbles: true }));
      setField(visibleOne('[aria-label="Search PDF text"]'), 'second page');
      const match = await waitUntil(() => visibleAll('button').find(b => b.textContent.includes('Library.pdf · Page 2')), 'PDF library search match');
      match.click();
      await waitUntil(() => visibleAll('span').some(el => el.textContent.trim() === 'Page 2 of 2') || document.body.innerText.includes('Page 2 of 2'), 'Reader search destination');
      await navigate('Home');
      clickButton('Backup .zip');
      await sleep(400);
      const sheetPreview = await waitUntil(() =>
        visibleOne('[aria-label="Open Preview Sheet"] [data-preview-kind="sheet"]'), 'saved Sheet thumbnail');
      const calendarPreview = await waitUntil(() =>
        visibleOne('[aria-label="Open Preview Calendar"] [data-preview-kind="calendar"]'), 'saved Calendar thumbnail');
      if (!sheetPreview.innerText.includes('4500') || !calendarPreview.innerText.includes('Review visible in preview')) {
        errors.push('Home thumbnails did not show saved Sheet and Calendar content');
      }
      clickButton('Open Preview Calendar');
      await sleep(100);
      clickButton('Agenda');
      const futureEvent = await waitUntil(() => visibleAll('button').find((button) => button.textContent.includes('Review visible in preview')), 'future calendar event');
      if (visibleOne('[aria-label="Close agenda"]')) clickButton('Close agenda');
      futureEvent.click();
      await waitUntil(() => visibleAll('[placeholder="Event title…"]').some((input) => input.value === 'Review visible in preview'), 'agenda opens the selected event');
      await waitUntil(() => visibleAll('h2').some((heading) => heading.textContent === 'December 2031'), 'agenda selection month');
      await navigate('Home');
      const pdfCard = await waitUntil(() => visibleOne('[aria-label="Open thumbnail.pdf"]'), 'PDF preview card');
      pdfCard.scrollIntoView();
      await waitUntil(() => pdfCard.querySelector('img')?.naturalWidth > 20, 'rendered PDF page thumbnail');
      const imageCard = visibleOne('[aria-label="Open thumbnail.png"]');
      imageCard.scrollIntoView();
      await waitUntil(() => imageCard.querySelector('img')?.naturalWidth === 1, 'actual image thumbnail');
      pdfCard.click();
      await waitUntil(() => visibleOne('[aria-label="PDF page 1 canvas"]')?.style.width, 'PDF opening from Home');
      await navigate('Home');
      clickButton('List view');
      await sleep(100);
      clickButton('Delete restore-check.md');
      await sleep(250);
      const missing = await window.filemanApi.readWorkspaceTextFile('restore-check.md');
      if (missing.ok) errors.push('Home did not move the document to Trash');
      const trashButton = Array.from(visibleAll('button')).find((button) => /^Trash [(]/.test(button.textContent.trim()));
      trashButton.click();
      await sleep(100);
      await window.filemanApi.writeWorkspaceTextFile('restore-check.md', '# Conflict');
      clickButton('Restore');
      await sleep(150);
      const conflict = await window.filemanApi.readWorkspaceTextFile('restore-check.md');
      if (conflict.value !== '# Conflict' || !visibleOne('[role="alert"]')?.innerText.includes('already exists')) errors.push('Trash restore did not surface the collision');
      await window.filemanApi.deleteWorkspaceFile('restore-check.md');
      clickButton('Restore');
      await sleep(150);
      const restored = await window.filemanApi.readWorkspaceTextFile('restore-check.md');
      if (restored.value !== '# Original') errors.push('Trash did not restore the original document bytes');

      clickButton('Close');
      clickButton('Delete restore-check.md');
      await waitUntil(() => !visibleOne('[aria-label="Delete restore-check.md"]'), 'deleted file before undo');
      window.dispatchEvent(new Event('fileman:undo'));
      await waitUntil(() => visibleOne('[aria-label="Delete restore-check.md"]'), 'Home undo restored file');

      await navigate('Docs');
      clickButton('Import');
      await waitUntil(() => visibleOne('.tiptap ol li:nth-child(2) br') && visibleOne('.tiptap ol li:nth-child(2)')?.textContent === 'Identifytools', 'editable imported list');
      clickButton('DOCX');
      return { ok: errors.length === 0, errors };
    })()
  `);

  if (!result.ok) throw new Error(result.errors.join('\n'));
  const editMenu = Menu.getApplicationMenu()?.items.find((item) => item.label === 'Edit')?.submenu;
  const undo = editMenu?.items.find((item) => item.label === 'Undo');
  const redo = editMenu?.items.find((item) => item.label === 'Redo');
  if (!undo || !redo) throw new Error('Undo and Redo are missing from the Edit menu.');
  await win.webContents.executeJavaScript(`
    (async () => {
      [...document.querySelectorAll('nav button')].find((button) => button.textContent.trim() === 'Docs').click();
      await new Promise((resolve) => setTimeout(resolve, 180));
      const editor = document.querySelector('[data-workspace-tab]:not([hidden]) .tiptap');
      editor.focus();
      const selection = window.getSelection();
      selection.selectAllChildren(editor);
      selection.collapseToEnd();
      document.execCommand('insertText', false, ' desktop menu undo probe');
    })()
  `);
  const hasProbe = () => win.webContents.executeJavaScript(
    'document.querySelector("[data-workspace-tab]:not([hidden]) .tiptap").textContent.includes("desktop menu undo probe")',
  );
  const waitForProbe = async (expected) => {
    for (let attempt = 0; attempt < 30; attempt++) {
      if (await hasProbe() === expected) return;
      await new Promise((resolve) => setTimeout(resolve, 80));
    }
    throw new Error('Docs Edit-menu undo or redo had no effect.');
  };
  await waitForProbe(true);
  undo.click(undo, win);
  await waitForProbe(false);
  redo.click(redo, win);
  await waitForProbe(true);

  const saved = await fs.readFile(path.join(tmpHome, 'Documents', 'FilemanDAL', 'e2e-check.txt'), 'utf8');
  if (saved !== 'hello-e2e') throw new Error('Production IPC did not write expected bytes.');

  await win.webContents.executeJavaScript('window.filemanApi.openReaderWindow({ section: "reader" })');
  let readerWin = null;
  for (let attempt = 0; attempt < 40; attempt++) {
    const allWins = BrowserWindow.getAllWindows();
    const candidate = allWins.find((w) => w.id !== win.id);
    if (candidate) {
      readerWin = candidate;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (!readerWin) throw new Error('openReaderWindow did not create a secondary BrowserWindow.');
  let readerReady = false;
  for (let attempt = 0; attempt < 40; attempt++) {
    readerReady = await readerWin.webContents.executeJavaScript(
      'document.body.innerText.includes("Reader Window") && document.body.innerText.includes("Open EPUB / PDF")',
    ).catch(() => false);
    if (readerReady) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (!readerReady) throw new Error('Secondary Reader window did not render Reader Window UI.');
  readerWin.close();

  // Study Search (Python + SQLite FTS5) E2E
  const { PDFDocument: StudyPdfDoc, StandardFonts: StudyFonts } = require('pdf-lib');
  const studyBooksDir = path.join(tmpHome, 'StudyBooks');
  const studySubDir = path.join(studyBooksDir, 'Thermodynamics');
  await fs.mkdir(studySubDir, { recursive: true });
  const sDoc = await StudyPdfDoc.create();
  const sFont = await sDoc.embedFont(StudyFonts.Helvetica);
  const sPage = sDoc.addPage([600, 800]);
  sPage.drawText('Past Question: Derive Carnot cycle thermal efficiency.', { x: 40, y: 720, size: 14, font: sFont });
  await fs.writeFile(path.join(studySubDir, 'ThermoPQ.pdf'), await sDoc.save());

  const studyReady = await win.webContents.executeJavaScript(`
    (async () => {
      const btn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent && b.textContent.trim() === 'Study Search');
      if (!btn) return 'missing-nav';
      btn.click();
      await new Promise((r) => setTimeout(r, 150));
      const idxRes = await window.filemanApi.studySearchIndexFolder(${JSON.stringify(studyBooksDir)});
      if (!idxRes.ok || idxRes.value.indexedDocs !== 1) return 'index-failed:' + JSON.stringify(idxRes);
      const searchRes = await window.filemanApi.studySearchQuery('Carnot', 'Thermodynamics', 10);
      if (!searchRes.ok || searchRes.value.results.length !== 1) return 'search-failed:' + JSON.stringify(searchRes);
      return searchRes.value.results[0].name === 'ThermoPQ.pdf' && searchRes.value.results[0].pageNumber === 1 ? 'ok' : 'bad-hit';
    })()
  `);
  if (studyReady !== 'ok') {
    throw new Error('Study Search E2E failed: ' + studyReady);
  }

  const compressCardVisible = await win.webContents.executeJavaScript(`
    (async () => {
      const btn = Array.from(document.querySelectorAll('nav button')).find((b) => b.textContent && b.textContent.trim() === 'Converter');
      if (!btn) return false;
      btn.click();
      await new Promise((r) => setTimeout(r, 150));
      const allBtn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent && b.textContent.trim() === 'All');
      if (allBtn) allBtn.click();
      await new Promise((r) => setTimeout(r, 100));
      return (
        document.body.innerText.includes('Compress PDF') &&
        document.body.innerText.includes('Compress Images') &&
        !!document.querySelector('select[aria-label="PDF compression preset"]')
      );
    })()
  `);
  if (!compressCardVisible) {
    throw new Error('Compress PDF card or preset selector missing in Converter.');
  }

  console.log('Electron E2E passed: navigation, theme, Docs page breaks, PDF inline editing, Sheets, Notes, Kanban, Diagrams, Calendar, Text Transform, Home thumbnails, Trash restore, Reader window mode, Study Search FTS5, and Compress PDF.');
}

app.whenReady().then(run).then(() => app.exit(0)).catch((err) => {
  console.error('E2E fatal error:', err);
  app.exit(1);
});
