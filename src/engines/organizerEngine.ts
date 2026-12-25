import {
  type OrganizerCategory,
  type OrganizerConfig,
  type OrganizerPlannedMove,
  type OrganizerRule,
} from '../shared/models';

export const ORGANIZER_STARTUP_DEFAULTS: Readonly<Pick<OrganizerConfig,
  'alwaysOn' | 'keepRunningInBackground' | 'launchAtLogin'>> = {
  alwaysOn: false,
  keepRunningInBackground: false,
  launchAtLogin: false,
};

export interface ScannedFileCandidate {
  readonly sourcePath: string;
  readonly fileName: string;
  readonly isDirectory: boolean;
  readonly isCodeProjectDir: boolean;
  readonly sizeBytes: number;
  readonly mtimeMs: number;
  readonly isDownloadsFolder: boolean;
}

export const DEFAULT_ORGANIZER_RULES: ReadonlyArray<OrganizerRule> = [
  {
    category: 'Videos',
    extensions: ['.mp4', '.mov', '.mkv', '.avi', '.webm', '.m4v'],
    targetSubfolder: 'Videos',
    enabled: true,
  },
  {
    category: 'Audio',
    extensions: ['.mp3', '.wav', '.flac', '.m4a', '.aac', '.ogg'],
    targetSubfolder: 'Audio',
    enabled: true,
  },
  {
    category: 'Images',
    extensions: ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.heic', '.psd', '.fig'],
    targetSubfolder: 'Images',
    enabled: true,
  },
  {
    category: 'Documents',
    extensions: ['.pdf', '.docx', '.doc', '.txt', '.md', '.rtf', '.epub', '.pages', '.fmdoc.json', '.fmnote.json'],
    targetSubfolder: 'Documents',
    enabled: true,
  },
  {
    category: 'Sheets & Data',
    extensions: ['.xlsx', '.xls', '.csv', '.tsv', '.json', '.xml', '.yaml', '.yml', '.fmsheet.json'],
    targetSubfolder: 'Sheets & Data',
    enabled: true,
  },
  {
    category: 'Presentations',
    extensions: ['.pptx', '.ppt', '.key', '.fmslide.json'],
    targetSubfolder: 'Presentations',
    enabled: true,
  },
  {
    category: 'Code & Projects',
    extensions: [
      '.ts', '.tsx', '.js', '.jsx', '.py', '.go', '.rs', '.java',
      '.cpp', '.c', '.h', '.html', '.css', '.scss', '.sh', '.sql', '.rb', '.php',
    ],
    targetSubfolder: 'Code',
    enabled: true,
  },
  {
    category: 'Archives & Installers',
    extensions: ['.zip', '.tar', '.gz', '.bz2', '.7z', '.rar', '.dmg', '.pkg', '.iso'],
    targetSubfolder: 'Archives & Installers',
    enabled: true,
  },
];

const IN_PROGRESS_SUFFIXES: ReadonlyArray<string> = [
  '.crdownload',
  '.download',
  '.part',
  '.tmp',
  '.opdownload',
];

const PROTECTED_PATH_PREFIXES: ReadonlyArray<string> = [
  '/System',
  '/Library',
  '/Applications',
  '/usr',
  '/bin',
  '/sbin',
];

const PROTECTED_HOME_SUBDIRS: ReadonlySet<string> = new Set<string>([
  'Applications',
  'Desktop',
  'Documents',
  'Downloads',
  'Library',
  'Movies',
  'Music',
  'Pictures',
  'Public',
]);

export function isInProgressDownload(fileName: string): boolean {
  const lower: string = fileName.toLowerCase();
  return IN_PROGRESS_SUFFIXES.some((ext) => lower.endsWith(ext));
}

const PROTECTED_EXACT_NAMES: ReadonlySet<string> = new Set<string>([
  'node_modules',
  'FilemanDAL',
  'FilemanDAL-Organized',
  'GitHub',
  'Music',
  'TV',
  'Photo Booth Library',
  'Photos Library.photoslibrary',
]);

export function isProtectedPathOrName(fullPath: string, fileName: string): boolean {
  if (fileName.startsWith('.')) return true;
  const lower: string = fileName.toLowerCase();
  if (lower.endsWith('.app') || lower.endsWith('.photoslibrary') || lower.endsWith('.musiclibrary') || lower.endsWith('.tvlibrary')) {
    return true;
  }
  if (PROTECTED_EXACT_NAMES.has(fileName)) return true;
  if (
    PROTECTED_HOME_SUBDIRS.has(fileName) &&
    /^\/Users\/[^/]+\/[^/]+$/.test(fullPath)
  ) {
    return true;
  }
  return PROTECTED_PATH_PREFIXES.some(
    (prefix) => fullPath === prefix || fullPath.startsWith(`${prefix}/`),
  );
}

function resolveNestedSubfolder(fileName: string, category: OrganizerCategory): string {
  const lower: string = fileName.toLowerCase();
  switch (category) {
    case 'Videos':
      return /(?:screen\s*recording|recording|loom|capture)/i.test(lower)
        ? 'Screen Recordings'
        : 'Clips & Movies';
    case 'Audio':
      return lower.endsWith('.wav') || lower.endsWith('.m4a')
        ? 'Voice & Recordings'
        : 'Music';
    case 'Images':
      if (/(?:screenshot|screen\s*shot|cleanshot|snip|capture)/i.test(lower)) {
        return 'Screenshots';
      }
      if (['.psd', '.fig', '.ai', '.sketch'].some((ext) => lower.endsWith(ext))) {
        return 'Design Files';
      }
      if (['.jpg', '.jpeg', '.heic', '.webp'].some((ext) => lower.endsWith(ext))) {
        return 'Photos';
      }
      return 'Graphics & Icons';
    case 'Documents':
      if (lower.endsWith('.pdf')) return 'PDFs';
      if (['.docx', '.doc', '.rtf', '.pages'].some((ext) => lower.endsWith(ext))) return 'Word';
      if (['.txt', '.md'].some((ext) => lower.endsWith(ext))) return 'Text & Markdown';
      if (lower.endsWith('.epub')) return 'Books & Readers';
      return 'Workspace Docs';
    case 'Sheets & Data':
      return ['.json', '.xml', '.yaml', '.yml'].some((ext) => lower.endsWith(ext))
        ? 'Structured Data'
        : 'Spreadsheets';
    case 'Presentations':
      return lower.endsWith('.fmslide.json') ? 'Workspace Slides' : 'PowerPoint & Keynote';
    case 'Code & Projects':
      if (['.ts', '.tsx', '.js', '.jsx', '.html', '.css', '.scss'].some((ext) => lower.endsWith(ext))) {
        return 'Web & TypeScript';
      }
      if (['.py', '.ipynb'].some((ext) => lower.endsWith(ext))) {
        return 'Python & Data';
      }
      if (['.sh', '.sql'].some((ext) => lower.endsWith(ext))) {
        return 'Scripts & SQL';
      }
      return 'Backend & Systems';
    case 'Archives & Installers':
      return ['.dmg', '.pkg', '.iso'].some((ext) => lower.endsWith(ext))
        ? 'Installers'
        : 'Archives';
    case 'Other': {
      const dotIdx: number = fileName.lastIndexOf('.');
      const extLabel: string = dotIdx > 0 ? fileName.slice(dotIdx + 1).toUpperCase() : '';
      return extLabel && /^[A-Z0-9_-]{1,12}$/.test(extLabel) ? extLabel : 'Misc';
    }
  }
}

function formatYearMonth(mtimeMs: number): string {
  const d = new Date(mtimeMs);
  const year: number = d.getFullYear();
  const month: string = String(d.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export function classifyFile(
  fileName: string,
  rules: ReadonlyArray<OrganizerRule>,
): { readonly category: OrganizerCategory; readonly targetSubfolder: string } {
  const lower: string = fileName.toLowerCase();
  for (const rule of rules) {
    if (!rule.enabled) continue;
    const matched: boolean = rule.extensions.some((ext) => lower.endsWith(ext.toLowerCase()));
    if (matched) {
      const nested: string = resolveNestedSubfolder(fileName, rule.category);
      return {
        category: rule.category,
        targetSubfolder: `${rule.targetSubfolder}/${nested}`,
      };
    }
  }
  const otherNested: string = resolveNestedSubfolder(fileName, 'Other');
  return { category: 'Other', targetSubfolder: `Other/${otherNested}` };
}

export function resolveCollisionFreePath(
  desiredPath: string,
  occupiedPaths: Set<string>,
): string {
  if (!occupiedPaths.has(desiredPath)) {
    occupiedPaths.add(desiredPath);
    return desiredPath;
  }
  const slashIdx: number = desiredPath.lastIndexOf('/');
  const dir: string = slashIdx >= 0 ? desiredPath.slice(0, slashIdx) : '';
  const baseName: string = slashIdx >= 0 ? desiredPath.slice(slashIdx + 1) : desiredPath;
  const dotIdx: number = baseName.lastIndexOf('.');
  const stem: string = dotIdx > 0 ? baseName.slice(0, dotIdx) : baseName;
  const ext: string = dotIdx > 0 ? baseName.slice(dotIdx) : '';

  let counter: number = 1;
  while (counter < 10_000) {
    const candidateName: string = `${stem} (${counter})${ext}`;
    const candidatePath: string = dir ? `${dir}/${candidateName}` : candidateName;
    if (!occupiedPaths.has(candidatePath)) {
      occupiedPaths.add(candidatePath);
      return candidatePath;
    }
    counter += 1;
  }
  return desiredPath;
}

export function buildOrganizationPlan(
  entries: ReadonlyArray<ScannedFileCandidate>,
  config: OrganizerConfig,
  nowMs: number,
  existingDestPaths: ReadonlySet<string> = new Set<string>(),
  ignoreGracePeriod = false,
): ReadonlyArray<OrganizerPlannedMove> {
  const occupied: Set<string> = new Set<string>(existingDestPaths);
  const graceMs: number = Math.max(0, config.downloadsGraceMinutes) * 60_000;
  const rootTrimmed: string = config.organizedRoot.replace(/\/+$/, '');
  const moves: OrganizerPlannedMove[] = [];

  for (const entry of entries) {
    if (isProtectedPathOrName(entry.sourcePath, entry.fileName)) continue;
    if (isInProgressDownload(entry.fileName)) continue;
    if (entry.sourcePath.startsWith(`${rootTrimmed}/`)) continue;

    if (entry.isDirectory) {
      if (!config.organizeLooseFolders) continue;
      if (entry.isCodeProjectDir) {
        const desired = `${rootTrimmed}/Code/Projects/${entry.fileName}`;
        const dest = resolveCollisionFreePath(desired, occupied);
        moves.push({
          sourcePath: entry.sourcePath,
          fileName: entry.fileName,
          category: 'Code & Projects',
          destinationPath: dest,
          sizeBytes: entry.sizeBytes,
          ageMinutes: Math.max(0, Math.floor((nowMs - entry.mtimeMs) / 60_000)),
          reason: 'Detected code project directory',
        });
      } else {
        const desired = `${rootTrimmed}/Folders/${entry.fileName}`;
        const dest = resolveCollisionFreePath(desired, occupied);
        moves.push({
          sourcePath: entry.sourcePath,
          fileName: entry.fileName,
          category: 'Other',
          destinationPath: dest,
          sizeBytes: entry.sizeBytes,
          ageMinutes: Math.max(0, Math.floor((nowMs - entry.mtimeMs) / 60_000)),
          reason: 'Loose folder arranged into Folders',
        });
      }
      continue;
    }

    const ageMs: number = Math.max(0, nowMs - entry.mtimeMs);
    if (entry.isDownloadsFolder && !ignoreGracePeriod && ageMs < graceMs) {
      continue;
    }

    const { category, targetSubfolder } = classifyFile(entry.fileName, config.rules);
    const monthSuffix: string = config.groupByMonth ? `/${formatYearMonth(entry.mtimeMs)}` : '';
    const desiredPath: string = `${rootTrimmed}/${targetSubfolder}${monthSuffix}/${entry.fileName}`;
    const destinationPath: string = resolveCollisionFreePath(desiredPath, occupied);

    moves.push({
      sourcePath: entry.sourcePath,
      fileName: entry.fileName,
      category,
      destinationPath,
      sizeBytes: entry.sizeBytes,
      ageMinutes: Math.floor(ageMs / 60_000),
      reason: entry.isDownloadsFolder
        ? `In Downloads for ${Math.floor(ageMs / 60_000)}m (≥ ${config.downloadsGraceMinutes}m)`
        : `Matched ${category} rule`,
    });
  }

  return moves;
}
