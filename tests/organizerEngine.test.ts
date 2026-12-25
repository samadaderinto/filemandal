import { describe, expect, it } from 'vitest';
import {
  buildOrganizationPlan,
  classifyFile,
  DEFAULT_ORGANIZER_RULES,
  ORGANIZER_STARTUP_DEFAULTS,
  isInProgressDownload,
  isProtectedPathOrName,
  resolveCollisionFreePath,
  type ScannedFileCandidate,
} from '../src/engines/organizerEngine';
import { type OrganizerConfig } from '../src/shared/models';

const baseConfig: OrganizerConfig = {
  alwaysOn: true,
  keepRunningInBackground: true,
  launchAtLogin: false,
  downloadsGraceMinutes: 10,
  watchedFolders: ['/Users/test/Downloads'],
  organizedRoot: '/Users/test/Documents/FilemanDAL-Organized',
  organizeLooseFolders: false,
  rules: DEFAULT_ORGANIZER_RULES,
};

describe('organizerEngine', () => {
  it('requires opt-in for automatic moves and background startup', (): void => {
    expect(ORGANIZER_STARTUP_DEFAULTS).toEqual({
      alwaysOn: false, keepRunningInBackground: false, launchAtLogin: false,
    });
  });
  it('classifies videos, code, documents, images, and archives accurately', () => {
    expect(classifyFile('lecture.mp4', DEFAULT_ORGANIZER_RULES).category).toBe('Videos');
    expect(classifyFile('app.tsx', DEFAULT_ORGANIZER_RULES).category).toBe('Code & Projects');
    expect(classifyFile('report.pdf', DEFAULT_ORGANIZER_RULES).category).toBe('Documents');
    expect(classifyFile('photo.heic', DEFAULT_ORGANIZER_RULES).category).toBe('Images');
    expect(classifyFile('installer.dmg', DEFAULT_ORGANIZER_RULES).category).toBe('Archives & Installers');
  });

  it('skips in-progress downloads and protected paths', () => {
    expect(isInProgressDownload('movie.mp4.crdownload')).toBe(true);
    expect(isInProgressDownload('archive.zip.part')).toBe(true);
    expect(isInProgressDownload('notes.pdf')).toBe(false);

    expect(isProtectedPathOrName('/Users/test/Downloads/.DS_Store', '.DS_Store')).toBe(true);
    expect(isProtectedPathOrName('/Applications/Safari.app', 'Safari.app')).toBe(true);
    expect(isProtectedPathOrName('/System/Library/CoreServices', 'CoreServices')).toBe(true);
    expect(isProtectedPathOrName('/Users/samad/Documents', 'Documents')).toBe(true);
    expect(isProtectedPathOrName('/Users/samad/Downloads', 'Downloads')).toBe(true);
    expect(isProtectedPathOrName('/Users/samad/Library', 'Library')).toBe(true);
    expect(isProtectedPathOrName('/Users/samad/DoneWithIt', 'DoneWithIt')).toBe(false);
  });

  it('enforces the 10-minute grace period for Downloads and avoids filename collisions', () => {
    const now = 1_700_000_000_000;
    const fiveMinAgo = now - 5 * 60_000;
    const elevenMinAgo = now - 11 * 60_000;

    const candidates: ReadonlyArray<ScannedFileCandidate> = [
      {
        sourcePath: '/Users/test/Downloads/fresh-video.mp4',
        fileName: 'fresh-video.mp4',
        isDirectory: false,
        isCodeProjectDir: false,
        sizeBytes: 1024,
        mtimeMs: fiveMinAgo,
        isDownloadsFolder: true,
      },
      {
        sourcePath: '/Users/test/Downloads/old-video.mp4',
        fileName: 'old-video.mp4',
        isDirectory: false,
        isCodeProjectDir: false,
        sizeBytes: 2048,
        mtimeMs: elevenMinAgo,
        isDownloadsFolder: true,
      },
      {
        sourcePath: '/Users/test/Downloads/partial.mp4.crdownload',
        fileName: 'partial.mp4.crdownload',
        isDirectory: false,
        isCodeProjectDir: false,
        sizeBytes: 512,
        mtimeMs: elevenMinAgo,
        isDownloadsFolder: true,
      },
    ];

    const existing = new Set<string>([
      '/Users/test/Documents/FilemanDAL-Organized/Videos/Clips & Movies/old-video.mp4',
    ]);
    const plan = buildOrganizationPlan(candidates, baseConfig, now, existing, false);

    expect(plan.length).toBe(1);
    expect(plan[0]?.fileName).toBe('old-video.mp4');
    expect(plan[0]?.destinationPath).toBe(
      '/Users/test/Documents/FilemanDAL-Organized/Videos/Clips & Movies/old-video (1).mp4',
    );
  });

  it('routes files into nested type subfolders, optional YYYY-MM folders, and loose/project folders', () => {
    expect(classifyFile('report.pdf', DEFAULT_ORGANIZER_RULES).targetSubfolder).toBe('Documents/PDFs');
    expect(classifyFile('contract.docx', DEFAULT_ORGANIZER_RULES).targetSubfolder).toBe('Documents/Word');
    expect(classifyFile('Screenshot 2026-12-03.png', DEFAULT_ORGANIZER_RULES).targetSubfolder).toBe(
      'Images/Screenshots',
    );
    expect(classifyFile('app.tsx', DEFAULT_ORGANIZER_RULES).targetSubfolder).toBe('Code/Web & TypeScript');
    expect(classifyFile('installer.dmg', DEFAULT_ORGANIZER_RULES).targetSubfolder).toBe(
      'Archives & Installers/Installers',
    );

    const mtime = new Date(2026, 11, 3, 10, 0, 0).getTime();
    const plan = buildOrganizationPlan(
      [
        {
          sourcePath: '/Users/test/Downloads/notes.pdf',
          fileName: 'notes.pdf',
          isDirectory: false,
          isCodeProjectDir: false,
          sizeBytes: 100,
          mtimeMs: mtime,
          isDownloadsFolder: false,
        },
        {
          sourcePath: '/Users/test/Downloads/my-repo',
          fileName: 'my-repo',
          isDirectory: true,
          isCodeProjectDir: true,
          sizeBytes: 0,
          mtimeMs: mtime,
          isDownloadsFolder: false,
        },
        {
          sourcePath: '/Users/test/Downloads/random-stuff',
          fileName: 'random-stuff',
          isDirectory: true,
          isCodeProjectDir: false,
          sizeBytes: 0,
          mtimeMs: mtime,
          isDownloadsFolder: false,
        },
      ],
      { ...baseConfig, groupByMonth: true, organizeLooseFolders: true },
      mtime + 60_000,
    );

    expect(plan.map((m) => m.destinationPath)).toEqual([
      '/Users/test/Documents/FilemanDAL-Organized/Documents/PDFs/2026-12/notes.pdf',
      '/Users/test/Documents/FilemanDAL-Organized/Code/Projects/my-repo',
      '/Users/test/Documents/FilemanDAL-Organized/Folders/random-stuff',
    ]);
  });

  it('resolves unique collision-free filenames', () => {
    const occupied = new Set<string>(['/tmp/Videos/clip.mp4', '/tmp/Videos/clip (1).mp4']);
    expect(resolveCollisionFreePath('/tmp/Videos/clip.mp4', occupied)).toBe(
      '/tmp/Videos/clip (2).mp4',
    );
  });
});
