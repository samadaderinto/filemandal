import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { parseStudySnippet } from '../src/engines/studySearchEngine';
import { createAppError } from '../src/shared/result';
import {
  type StudyIndexState,
  transitionStudyIndexState,
} from '../src/shared/stateMachines';

describe('StudyIndexState machine', () => {
  it('transitions cleanly across idle -> indexing -> ready and rejects concurrent indexing', () => {
    const initial: StudyIndexState = { status: 'idle', rootDir: '' };
    const started = transitionStudyIndexState(initial, {
      type: 'START_INDEX',
      rootDir: '/Users/test/Books',
      timestamp: 1000,
    });
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    expect(started.value.status).toBe('indexing');

    const concurrent = transitionStudyIndexState(started.value, {
      type: 'START_INDEX',
      rootDir: '/Users/test/Books',
      timestamp: 1005,
    });
    expect(concurrent.ok).toBe(false);

    const ready = transitionStudyIndexState(started.value, {
      type: 'INDEX_SUCCEEDED',
      rootDir: '/Users/test/Books',
      indexedDocs: 4,
      totalPages: 52,
    });
    expect(ready.ok).toBe(true);
    if (!ready.ok) return;
    expect(ready.value).toEqual({
      status: 'ready',
      rootDir: '/Users/test/Books',
      indexedDocs: 4,
      totalPages: 52,
    });

    const failed = transitionStudyIndexState(started.value, {
      type: 'INDEX_FAILED',
      rootDir: '/Users/test/Books',
      error: createAppError('CONVERSION_FAILED', 'Python failed'),
    });
    expect(failed.ok).toBe(true);
    if (!failed.ok) return;
    expect(failed.value.status).toBe('error');
  });
});

describe('parseStudySnippet', () => {
  it('splits FTS5 match markers into highlighted and plain segments', () => {
    const segments = parseStudySnippet(
      'Solve the [[MATCH]]Bernoulli[[/MATCH]] differential [[MATCH]]equation[[/MATCH]].',
    );
    expect(segments).toEqual([
      { text: 'Solve the ', highlighted: false },
      { text: 'Bernoulli', highlighted: true },
      { text: ' differential ', highlighted: false },
      { text: 'equation', highlighted: true },
      { text: '.', highlighted: false },
    ]);
  });
});

describe('Python SQLite FTS5 study_indexer.py', () => {
  it('indexes a real multi-page PDF, searches page content, and diffs incremental changes', async () => {
    const tmpRoot: string = await fs.mkdtemp(path.join(os.tmpdir(), 'filemandal-study-'));
    try {
      const booksDir: string = path.join(tmpRoot, 'books');
      const physicsDir: string = path.join(booksDir, 'Physics');
      await fs.mkdir(physicsDir, { recursive: true });

      const pdfDoc = await PDFDocument.create();
      const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
      const p1 = pdfDoc.addPage([600, 800]);
      p1.drawText('Lecture 1: Classical Kinematics and Newton Laws', { x: 40, y: 720, size: 14, font });
      const p2 = pdfDoc.addPage([600, 800]);
      p2.drawText('Past Question 2: Derive the Hamiltonian operator for a harmonic oscillator.', {
        x: 40,
        y: 720,
        size: 14,
        font,
      });
      const pdfBytes: Uint8Array = await pdfDoc.save();
      const pdfPath: string = path.join(physicsDir, 'PHY201_PastQuestions.pdf');
      await fs.writeFile(pdfPath, pdfBytes);

      const dbPath: string = path.join(tmpRoot, 'study.sqlite');
      const scriptPath: string = path.resolve(process.cwd(), 'python', 'study_indexer.py');

      const indexOut: string = execFileSync(
        'python3',
        [scriptPath, 'index', '--db', dbPath, '--root', booksDir],
        { encoding: 'utf8' },
      );
      const indexJson = JSON.parse(indexOut) as {
        ok: boolean;
        indexedDocs: number;
        totalPages: number;
        folderTags: string[];
      };
      expect(indexJson.ok).toBe(true);
      expect(indexJson.indexedDocs).toBe(1);
      expect(indexJson.totalPages).toBe(2);
      expect(indexJson.folderTags).toEqual(['Physics']);

      const searchOut: string = execFileSync(
        'python3',
        [scriptPath, 'search', '--db', dbPath, '--query', 'Hamiltonian', '--folder', 'Physics'],
        { encoding: 'utf8' },
      );
      const searchJson = JSON.parse(searchOut) as {
        ok: boolean;
        results: Array<{ path: string; pageNumber: number; snippet: string; folderTag: string }>;
      };
      expect(searchJson.ok).toBe(true);
      expect(searchJson.results.length).toBe(1);
      expect(searchJson.results[0]?.path).toBe(pdfPath);
      expect(searchJson.results[0]?.pageNumber).toBe(2);
      expect(searchJson.results[0]?.folderTag).toBe('Physics');
      expect(searchJson.results[0]?.snippet).toContain('[[MATCH]]Hamiltonian[[/MATCH]]');

      const diffOut: string = execFileSync(
        'python3',
        [scriptPath, 'diff', '--db', dbPath, '--root', booksDir],
        { encoding: 'utf8' },
      );
      const diffJson = JSON.parse(diffOut) as {
        changed: unknown[];
        removed: string[];
        unchangedCount: number;
      };
      expect(diffJson.changed).toHaveLength(0);
      expect(diffJson.removed).toHaveLength(0);
      expect(diffJson.unchangedCount).toBe(1);

      await fs.rm(pdfPath);
      const diffAfterDelete = JSON.parse(
        execFileSync('python3', [scriptPath, 'diff', '--db', dbPath, '--root', booksDir], {
          encoding: 'utf8',
        }),
      ) as { removed: string[] };
      expect(diffAfterDelete.removed).toEqual([pdfPath]);
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });
});
