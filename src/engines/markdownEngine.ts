export interface DocOutlineHeading {
  readonly id: string;
  readonly level: 1 | 2 | 3;
  readonly text: string;
}

export interface DocTemplate {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly title: string;
  readonly htmlContent: string;
}

export const DOC_TEMPLATES: ReadonlyArray<DocTemplate> = [
  {
    id: 'blank',
    name: 'Blank Document',
    description: 'Clean slate for notes, essays, or specs.',
    title: 'Untitled Document',
    htmlContent: '<p>Start writing your local document here…</p>',
  },
  {
    id: 'meeting-notes',
    name: 'Meeting Notes',
    description: 'Agenda, attendees, discussion, and action items.',
    title: 'Meeting Notes',
    htmlContent:
      '<h1>Meeting Notes</h1><p><strong>Date:</strong> Today</p><p><strong>Attendees:</strong></p><ul><li>Person A</li><li>Person B</li></ul><h2>Agenda</h2><ol><li>Status updates</li><li>Key decisions</li></ol><h2>Action Items</h2><ul><li>[ ] Follow-up task</li></ul>',
  },
  {
    id: 'project-report',
    name: 'Project Report',
    description: 'Executive summary, milestones, and metrics.',
    title: 'Project Report',
    htmlContent:
      '<h1>Project Report</h1><h2>Executive Summary</h2><p>Summarize the key outcomes and goals here.</p><h2>Milestones</h2><table><thead><tr><th>Milestone</th><th>Status</th><th>Owner</th></tr></thead><tbody><tr><td>Phase 1</td><td>Completed</td><td>Team</td></tr></tbody></table><h2>Next Steps</h2><p>Outline upcoming priorities.</p>',
  },
  {
    id: 'resume',
    name: 'Resume / CV',
    description: 'Clean single-column professional resume.',
    title: 'Resume — Your Name',
    htmlContent:
      '<h1>Your Name</h1><p>City, Country · email@example.com</p><h2>Summary</h2><p>Experienced builder focused on reliable local-first software.</p><h2>Experience</h2><p><strong>Role Title</strong> — Company (2023–Present)</p><ul><li>Delivered key product features.</li></ul><h2>Skills</h2><p>TypeScript, React, Product Design</p>',
  },
];

export function extractHeadingsFromHtml(html: string): ReadonlyArray<DocOutlineHeading> {
  const headings: DocOutlineHeading[] = [];
  const regex: RegExp = /<h([1-3])[^>]*>([\s\S]*?)<\/h\1>/gi;
  let match: RegExpExecArray | null = regex.exec(html);
  let idx: number = 0;

  while (match !== null) {
    const levelNum: number = Number(match[1]);
    const level: 1 | 2 | 3 = levelNum === 1 ? 1 : levelNum === 2 ? 2 : 3;
    const rawText: string = (match[2] ?? '').replace(/<[^>]+>/g, '').trim();
    if (rawText.length > 0) {
      headings.push({
        id: `heading-${idx}`,
        level,
        text: rawText,
      });
      idx += 1;
    }
    match = regex.exec(html);
  }
  return headings;
}

export function htmlToMarkdown(html: string): string {
  return html
    .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, '# $1\n\n')
    .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, '## $1\n\n')
    .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, '### $1\n\n')
    .replace(/<strong[^>]*>([\s\S]*?)<\/strong>/gi, '**$1**')
    .replace(/<b[^>]*>([\s\S]*?)<\/b>/gi, '**$1**')
    .replace(/<em[^>]*>([\s\S]*?)<\/em>/gi, '*$1*')
    .replace(/<i[^>]*>([\s\S]*?)<\/i>/gi, '*$1*')
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, '- $1\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function markdownToHtml(markdown: string): string {
  const lines: string[] = markdown.replace(/\r\n/g, '\n').split('\n');
  const htmlBlocks: string[] = [];
  let inList: boolean = false;

  const formatInline = (text: string): string =>
    text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.+?)\*/g, '<em>$1</em>');

  for (const rawLine of lines) {
    const line: string = rawLine.trim();
    if (line.length === 0) {
      if (inList) {
        htmlBlocks.push('</ul>');
        inList = false;
      }
      continue;
    }

    if (line.startsWith('### ')) {
      if (inList) {
        htmlBlocks.push('</ul>');
        inList = false;
      }
      htmlBlocks.push(`<h3>${formatInline(line.slice(4))}</h3>`);
    } else if (line.startsWith('## ')) {
      if (inList) {
        htmlBlocks.push('</ul>');
        inList = false;
      }
      htmlBlocks.push(`<h2>${formatInline(line.slice(3))}</h2>`);
    } else if (line.startsWith('# ')) {
      if (inList) {
        htmlBlocks.push('</ul>');
        inList = false;
      }
      htmlBlocks.push(`<h1>${formatInline(line.slice(2))}</h1>`);
    } else if (line.startsWith('- ') || line.startsWith('* ')) {
      if (!inList) {
        htmlBlocks.push('<ul>');
        inList = true;
      }
      htmlBlocks.push(`<li>${formatInline(line.slice(2))}</li>`);
    } else {
      if (inList) {
        htmlBlocks.push('</ul>');
        inList = false;
      }
      htmlBlocks.push(`<p>${formatInline(line)}</p>`);
    }
  }

  if (inList) {
    htmlBlocks.push('</ul>');
  }
  return htmlBlocks.join('');
}
