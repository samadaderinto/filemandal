export interface StudyIndexStats {
  readonly indexedDocs: number;
  readonly totalPages: number;
  readonly folderTags: ReadonlyArray<string>;
  readonly dbPath: string;
  readonly rootDir: string;
  readonly lastIndexedAt: number | null;
  readonly updatedDocs?: number;
  readonly removedDocs?: number;
  readonly unchangedDocs?: number;
}

export interface StudySearchResult {
  readonly path: string;
  readonly name: string;
  readonly folderTag: string;
  readonly pageNumber: number;
  readonly snippet: string;
  readonly score: number;
}

export interface StudySearchResponse {
  readonly query: string;
  readonly results: ReadonlyArray<StudySearchResult>;
}

export interface StudySnippetSegment {
  readonly text: string;
  readonly highlighted: boolean;
}

const MATCH_OPEN: string = '[[MATCH]]';
const MATCH_CLOSE: string = '[[/MATCH]]';

/**
 * Splits a SQLite FTS5 snippet containing `[[MATCH]]...[[/MATCH]]` markers
 * into safe renderable text segments.
 */
export function parseStudySnippet(snippet: string): ReadonlyArray<StudySnippetSegment> {
  if (!snippet) return [];
  const segments: StudySnippetSegment[] = [];
  let cursor: number = 0;

  while (cursor < snippet.length) {
    const startIdx: number = snippet.indexOf(MATCH_OPEN, cursor);
    if (startIdx === -1) {
      segments.push({ text: snippet.slice(cursor), highlighted: false });
      break;
    }
    if (startIdx > cursor) {
      segments.push({ text: snippet.slice(cursor, startIdx), highlighted: false });
    }
    const contentStart: number = startIdx + MATCH_OPEN.length;
    const endIdx: number = snippet.indexOf(MATCH_CLOSE, contentStart);
    if (endIdx === -1) {
      segments.push({ text: snippet.slice(contentStart), highlighted: false });
      break;
    }
    const matchedText: string = snippet.slice(contentStart, endIdx);
    if (matchedText) {
      segments.push({ text: matchedText, highlighted: true });
    }
    cursor = endIdx + MATCH_CLOSE.length;
  }

  return segments;
}

export function formatStudyTimestamp(ts: number | null): string {
  if (!ts) return 'Never';
  return new Date(ts).toLocaleString();
}
