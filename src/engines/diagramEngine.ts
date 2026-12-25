import { type DiagramKind } from '../shared/models';

function escapeSvg(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

interface ParsedNode {
  readonly id: string;
  readonly label: string;
  readonly shape: 'rect' | 'diamond' | 'round';
}

function parseNodeToken(raw: string): ParsedNode {
  const t: string = raw.trim();
  const diamondMatch = t.match(/^([A-Za-z0-9_-]+)\{(.+)\}$/);
  if (diamondMatch?.[1] && diamondMatch[2]) {
    return { id: diamondMatch[1], label: diamondMatch[2].trim(), shape: 'diamond' };
  }
  const roundMatch = t.match(/^([A-Za-z0-9_-]+)\((.+)\)$/);
  if (roundMatch?.[1] && roundMatch[2]) {
    return { id: roundMatch[1], label: roundMatch[2].trim(), shape: 'round' };
  }
  const rectMatch = t.match(/^([A-Za-z0-9_-]+)\[(.+)\]$/);
  if (rectMatch?.[1] && rectMatch[2]) {
    return { id: rectMatch[1], label: rectMatch[2].trim(), shape: 'rect' };
  }
  return { id: t, label: t, shape: 'rect' };
}

const FLOW_HEADER: RegExp = /^(?:flowchart|graph)[ \t]+(LR|TD|TB)[ \t]*;?$/im;

export function getFlowDirection(code: string): 'LR' | 'TD' {
  return FLOW_HEADER.exec(code)?.[1]?.toUpperCase() === 'LR' ? 'LR' : 'TD';
}

export function setFlowDirection(code: string, direction: 'LR' | 'TD'): string {
  return FLOW_HEADER.test(code) ? code.replace(FLOW_HEADER, `flowchart ${direction}`) : `flowchart ${direction}\n${code}`;
}

function renderFlowchartSvg(code: string): string {
  const horizontal: boolean = getFlowDirection(code) === 'LR';
  const lines: string[] = code
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('//') && !/^(?:flowchart|graph)(?:\s|$)/i.test(l));

  const nodesMap = new Map<string, ParsedNode>();
  const edges: Array<{ readonly from: string; readonly to: string; readonly label: string }> = [];

  for (const line of lines) {
    const tokens: string[] = line.split(/(-+>(?:\|[^|]+\|)?)(?![^\[\]{}()]*[\]})])/);
    let previous: ParsedNode | undefined;
    for (let index: number = 0; index < tokens.length; index += 2) {
      const node: ParsedNode = parseNodeToken(tokens[index] ?? '');
      if (!node.id) continue;
      const existing: ParsedNode | undefined = nodesMap.get(node.id);
      if (!existing || node.label !== node.id || node.shape !== 'rect') nodesMap.set(node.id, node);
      if (previous) {
        const label: string = tokens[index - 1]?.split('|')[1]?.trim() ?? '';
        edges.push({ from: previous.id, to: node.id, label });
      }
      previous = node;
    }
  }

  const nodes = Array.from(nodesMap.values());
  if (nodes.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="760" height="320" viewBox="0 0 760 320"><rect width="100%" height="100%" fill="#FFFFFF"/><text x="380" y="160" text-anchor="middle" fill="#94A3B8" font-family="sans-serif" font-size="14">Type nodes like: A[Start] -&gt; B{Valid?} -&gt; C[Done]</text></svg>`;
  }

  const incoming: Map<string, number> = new Map(nodes.map((node: ParsedNode): [string, number] => [node.id, 0]));
  const outgoing: Map<string, string[]> = new Map();
  for (const edge of edges) {
    incoming.set(edge.to, (incoming.get(edge.to) ?? 0) + 1);
    const targets: string[] = outgoing.get(edge.from) ?? [];
    targets.push(edge.to);
    outgoing.set(edge.from, targets);
  }

  const depths: Map<string, number> = new Map();
  const queue: string[] = nodes.filter((node: ParsedNode): boolean => incoming.get(node.id) === 0)
    .map((node: ParsedNode): string => node.id);
  for (let index: number = 0; index < queue.length; index += 1) {
    const id: string = queue[index]!;
    for (const target of outgoing.get(id) ?? []) {
      depths.set(target, Math.max(depths.get(target) ?? 0, (depths.get(id) ?? 0) + 1));
      const remaining: number = (incoming.get(target) ?? 1) - 1;
      incoming.set(target, remaining);
      if (remaining === 0) queue.push(target);
    }
  }

  const slots: Map<number, number> = new Map();
  const nodePos: Map<string, { readonly x: number; readonly y: number; readonly w: number; readonly h: number }> = new Map();
  let cols: number = 0;
  let rows: number = 0;
  for (const node of nodes) {
    const depth: number = depths.get(node.id) ?? 0;
    const slot: number = slots.get(depth) ?? 0;
    slots.set(depth, slot + 1);
    const col: number = horizontal ? depth : slot;
    const row: number = horizontal ? slot : depth;
    cols = Math.max(cols, col + 1);
    rows = Math.max(rows, row + 1);
    nodePos.set(node.id, { x: 60 + col * 240, y: 50 + row * 120, w: 160, h: 56 });
  }

  const width: number = Math.max(760, cols * 240 + 100);
  const height: number = Math.max(360, rows * 120 + 80);

  const edgeSvgs: string[] = edges.map((e) => {
    const p1 = nodePos.get(e.from);
    const p2 = nodePos.get(e.to);
    if (!p1 || !p2) return '';
    const dx: number = p2.x - p1.x;
    const dy: number = p2.y - p1.y;
    const across: boolean = (horizontal && dx !== 0) || dy === 0;
    const direction: number = Math.sign(across ? dx : dy);
    const fromShape: ParsedNode['shape'] | undefined = nodesMap.get(e.from)?.shape;
    const toShape: ParsedNode['shape'] | undefined = nodesMap.get(e.to)?.shape;
    const fromX: number = p1.w / 2 + (fromShape === 'diamond' ? 8 : 0);
    const toX: number = p2.w / 2 + (toShape === 'diamond' ? 8 : 0);
    const fromY: number = p1.h / 2 + (fromShape === 'diamond' ? 6 : 0);
    const toY: number = p2.h / 2 + (toShape === 'diamond' ? 6 : 0);
    if (e.from === e.to) {
      const x: number = p1.x + p1.w / 2;
      const y: number = p1.y + p1.h / 2;
      return `<path d="M ${x} ${y - fromY} C ${x + 100} ${y - 95}, ${x + 145} ${y}, ${x + fromX + 2} ${y}" fill="none" stroke="#475569" stroke-width="2" marker-end="url(#arrow)"/>`;
    }
    const x1: number = p1.x + p1.w / 2 + (across ? direction * fromX : 0);
    const y1: number = p1.y + p1.h / 2 + (across ? 0 : direction * fromY);
    const x2: number = p2.x + p2.w / 2 - (across ? direction * (toX + 2) : 0);
    const y2: number = p2.y + p2.h / 2 - (across ? 0 : direction * (toY + 2));
    const mx: number = (x1 + x2) / 2;
    const my: number = (y1 + y2) / 2;
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#475569" stroke-width="2" marker-end="url(#arrow)" />${
      e.label
        ? `<rect x="${mx - 28}" y="${my - 11}" width="56" height="20" rx="4" fill="#F8FAFC" stroke="#CBD5E1"/><text x="${mx}" y="${my + 3}" text-anchor="middle" font-family="sans-serif" font-size="11" fill="#334155">${escapeSvg(e.label)}</text>`
        : ''
    }`;
  });

  const nodeSvgs: string[] = nodes.map((n) => {
    const p = nodePos.get(n.id)!;
    const cx: number = p.x + p.w / 2;
    const cy: number = p.y + p.h / 2;
    if (n.shape === 'diamond') {
      return `<polygon points="${cx},${p.y - 6} ${p.x + p.w + 8},${cy} ${cx},${p.y + p.h + 6} ${p.x - 8},${cy}" fill="#FEF3C7" stroke="#D97706" stroke-width="2"/><text x="${cx}" y="${cy + 4}" text-anchor="middle" font-family="sans-serif" font-size="13" font-weight="600" fill="#78350F">${escapeSvg(n.label)}</text>`;
    }
    const rx: number = n.shape === 'round' ? 28 : 10;
    return `<rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" rx="${rx}" fill="#EFF6FF" stroke="#2563EB" stroke-width="2"/><text x="${cx}" y="${cy + 4}" text-anchor="middle" font-family="sans-serif" font-size="13" font-weight="600" fill="#1E3A8A">${escapeSvg(n.label)}</text>`;
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#475569"/></marker></defs>
    <rect width="100%" height="100%" fill="#FFFFFF"/>
    ${edgeSvgs.join('')}
    ${nodeSvgs.join('')}
  </svg>`;
}

function renderSequenceSvg(code: string): string {
  const lines: string[] = code
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('sequenceDiagram'));
  const actors: string[] = [];
  const msgs: Array<{ readonly from: string; readonly to: string; readonly text: string }> = [];
  for (const line of lines) {
    const m = line.match(/^([A-Za-z0-9_ ]+?)\s*-+>\s*([A-Za-z0-9_ ]+?)\s*:\s*(.+)$/);
    if (m?.[1] && m[2] && m[3]) {
      const from = m[1].trim();
      const to = m[2].trim();
      if (!actors.includes(from)) actors.push(from);
      if (!actors.includes(to)) actors.push(to);
      msgs.push({ from, to, text: m[3].trim() });
    }
  }
  if (actors.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="760" height="320" viewBox="0 0 760 320"><rect width="100%" height="100%" fill="#FFFFFF"/><text x="380" y="160" text-anchor="middle" fill="#94A3B8" font-family="sans-serif" font-size="14">Type messages like: Client -&gt; API: POST /login</text></svg>`;
  }
  const width: number = Math.max(760, actors.length * 200 + 80);
  const height: number = Math.max(360, msgs.length * 56 + 130);
  const actorX = new Map<string, number>();
  actors.forEach((a, i) => actorX.set(a, 110 + i * 200));

  const lifelines = actors
    .map((a) => {
      const x = actorX.get(a)!;
      return `<rect x="${x - 60}" y="24" width="120" height="38" rx="8" fill="#EEF2FF" stroke="#4F46E5" stroke-width="2"/><text x="${x}" y="48" text-anchor="middle" font-family="sans-serif" font-size="13" font-weight="600" fill="#312E81">${escapeSvg(a)}</text><line x1="${x}" y1="62" x2="${x}" y2="${height - 24}" stroke="#CBD5E1" stroke-dasharray="5,5" stroke-width="2"/>`;
    })
    .join('');

  const arrows = msgs
    .map((m, idx) => {
      const x1 = actorX.get(m.from)!;
      const x2 = actorX.get(m.to)!;
      const y = 104 + idx * 54;
      return `<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="#0F172A" stroke-width="2" marker-end="url(#seq-arrow)"/><text x="${(x1 + x2) / 2}" y="${y - 8}" text-anchor="middle" font-family="sans-serif" font-size="12" fill="#334155">${escapeSvg(m.text)}</text>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <defs><marker id="seq-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#0F172A"/></marker></defs>
    <rect width="100%" height="100%" fill="#FFFFFF"/>
    ${lifelines}${arrows}
  </svg>`;
}

function renderErdSvg(code: string): string {
  const lines: string[] = code
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('erDiagram'));
  const entities: string[] = [];
  const entityFields = new Map<string, string[]>();
  const rels: Array<{ readonly a: string; readonly b: string; readonly label: string }> = [];
  for (const line of lines) {
    const entityMatch = line.match(/^([A-Za-z0-9_]+)\s*\{([^}]*)\}$/);
    if (entityMatch?.[1]) {
      const name = entityMatch[1].trim();
      if (!entities.includes(name)) entities.push(name);
      const fields = (entityMatch[2] ?? '')
        .split(',')
        .map((f) => f.trim())
        .filter((f) => f.length > 0);
      entityFields.set(name, fields);
      continue;
    }
    const m = line.match(/^([A-Za-z0-9_]+)\s+[^\s]+\s+([A-Za-z0-9_]+)\s*:\s*(.+)$/);
    if (m?.[1] && m[2] && m[3]) {
      if (!entities.includes(m[1])) entities.push(m[1]);
      if (!entities.includes(m[2])) entities.push(m[2]);
      rels.push({ a: m[1], b: m[2], label: m[3].trim() });
    }
  }
  if (entities.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="760" height="320" viewBox="0 0 760 320"><rect width="100%" height="100%" fill="#FFFFFF"/><text x="380" y="160" text-anchor="middle" fill="#94A3B8" font-family="sans-serif" font-size="14">Type relations like: User ||--o{ Order : places</text></svg>`;
  }
  const maxFields = Math.max(0, ...entities.map((e) => (entityFields.get(e) ?? []).length));
  const boxHeight = Math.max(80, 48 + maxFields * 18);
  const width = Math.max(760, entities.length * 220 + 60);
  const height = Math.max(340, 140 + boxHeight);
  const pos = new Map<string, number>();
  entities.forEach((e, i) => pos.set(e, 110 + i * 220));
  const relSvgs = rels
    .map((r) => {
      const x1 = pos.get(r.a)!;
      const x2 = pos.get(r.b)!;
      const cy = 90 + boxHeight / 2;
      return `<line x1="${x1}" y1="${cy}" x2="${x2}" y2="${cy}" stroke="#0D9488" stroke-width="2"/><text x="${(x1 + x2) / 2}" y="${cy - 12}" text-anchor="middle" font-family="sans-serif" font-size="12" fill="#0F766E">${escapeSvg(r.label)}</text>`;
    })
    .join('');
  const boxSvgs = entities
    .map((e) => {
      const x = pos.get(e)!;
      const fields = entityFields.get(e) ?? [];
      const h = Math.max(80, 48 + fields.length * 18);
      const fieldText = fields
        .map(
          (f, idx) =>
            `<text x="${x - 56}" y="${132 + idx * 18}" font-family="sans-serif" font-size="11" fill="#0F766E">${escapeSvg(f)}</text>`,
        )
        .join('');
      const headerY = fields.length > 0 ? 114 : 134;
      return `<rect x="${x - 70}" y="90" width="140" height="${h}" rx="8" fill="#F0FDFA" stroke="#0D9488" stroke-width="2"/><text x="${x}" y="${headerY}" text-anchor="middle" font-family="sans-serif" font-size="14" font-weight="700" fill="#134E4A">${escapeSvg(e)}</text>${fieldText}`;
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="#FFFFFF"/>${relSvgs}${boxSvgs}</svg>`;
}

function renderMindmapSvg(code: string, dark: boolean): string {
  const lines: string[] = code
    .split('\n')
    .filter((l) => l.trim().length > 0 && !l.trim().startsWith('mindmap'));
  const bg = dark ? '#0F172A' : '#FFFFFF';
  const muted = dark ? '#94A3B8' : '#94A3B8';
  if (lines.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="760" height="320" viewBox="0 0 760 320"><rect width="100%" height="100%" fill="${bg}"/><text x="380" y="160" text-anchor="middle" fill="${muted}" font-family="sans-serif" font-size="14">Indent lines to build a mindmap (e.g. Root, then 2-space children)</text></svg>`;
  }

  interface MindNode {
    readonly id: string;
    readonly label: string;
    readonly depth: number;
    readonly parentIdx: number | null;
  }

  const nodes: MindNode[] = [];
  const stack: Array<{ readonly depth: number; readonly idx: number }> = [];
  lines.forEach((raw, idx) => {
    const spaces = raw.search(/\S/);
    const depth = spaces < 0 ? 0 : Math.floor(spaces / 2);
    while (stack.length > 0 && stack[stack.length - 1]!.depth >= depth) {
      stack.pop();
    }
    const parentIdx = stack.length > 0 ? stack[stack.length - 1]!.idx : null;
    nodes.push({ id: `m-${idx}`, label: raw.trim(), depth, parentIdx });
    stack.push({ depth, idx });
  });

  const maxDepth = Math.max(0, ...nodes.map((n) => n.depth));
  const width = Math.max(760, (maxDepth + 1) * 220 + 80);
  const height = Math.max(360, nodes.length * 56 + 60);
  const positions = nodes.map((n, idx) => ({
    x: 40 + n.depth * 220,
    y: 36 + idx * 54,
    w: 168,
    h: 38,
  }));

  const edgeColor = dark ? '#64748B' : '#94A3B8';
  const edgesSvg = nodes
    .map((n, idx) => {
      if (n.parentIdx === null) return '';
      const p = positions[n.parentIdx]!;
      const c = positions[idx]!;
      const x1 = p.x + p.w;
      const y1 = p.y + p.h / 2;
      const x2 = c.x;
      const y2 = c.y + c.h / 2;
      const mx = (x1 + x2) / 2;
      return `<path d="M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}" fill="none" stroke="${edgeColor}" stroke-width="2"/>`;
    })
    .join('');

  const palette = dark
    ? ['#1E3A8A', '#065F46', '#7C2D12', '#581C87']
    : ['#DBEAFE', '#D1FAE5', '#FFEDD5', '#F3E8FF'];
  const strokes = ['#2563EB', '#10B981', '#EA580C', '#9333EA'];
  const textFill = dark ? '#F8FAFC' : '#0F172A';

  const nodesSvg = nodes
    .map((n, idx) => {
      const p = positions[idx]!;
      const fill = palette[n.depth % palette.length]!;
      const stroke = strokes[n.depth % strokes.length]!;
      return `<rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" rx="19" fill="${fill}" stroke="${stroke}" stroke-width="2"/><text x="${p.x + p.w / 2}" y="${p.y + 23}" text-anchor="middle" font-family="sans-serif" font-size="12" font-weight="600" fill="${textFill}">${escapeSvg(n.label)}</text>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="${bg}"/>${edgesSvg}${nodesSvg}</svg>`;
}

function renderGanttSvg(code: string, dark: boolean): string {
  const lines = code
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('gantt'));
  const bg = dark ? '#0F172A' : '#FFFFFF';
  const textFill = dark ? '#F8FAFC' : '#0F172A';
  const tasks: Array<{ readonly name: string; readonly start: number; readonly len: number }> = [];
  for (const line of lines) {
    const m = line.match(/^(.+?)\s*:\s*(\d+)\s*,\s*(\d+)$/);
    if (m?.[1] && m[2] && m[3]) {
      tasks.push({ name: m[1].trim(), start: Number(m[2]), len: Math.max(1, Number(m[3])) });
    } else {
      tasks.push({ name: line, start: tasks.length * 2, len: 3 });
    }
  }
  if (tasks.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="760" height="320" viewBox="0 0 760 320"><rect width="100%" height="100%" fill="${bg}"/><text x="380" y="160" text-anchor="middle" fill="#94A3B8" font-family="sans-serif" font-size="14">Type tasks like: Design : 0, 4</text></svg>`;
  }
  const maxUnit = Math.max(10, ...tasks.map((t) => t.start + t.len));
  const width = 760;
  const height = Math.max(320, tasks.length * 46 + 80);
  const chartLeft = 180;
  const chartWidth = 540;
  const bars = tasks
    .map((t, i) => {
      const y = 44 + i * 44;
      const x = chartLeft + (t.start / maxUnit) * chartWidth;
      const w = Math.max(18, (t.len / maxUnit) * chartWidth);
      return `<text x="20" y="${y + 18}" font-family="sans-serif" font-size="12" font-weight="600" fill="${textFill}">${escapeSvg(t.name)}</text><rect x="${x}" y="${y}" width="${w}" height="26" rx="6" fill="#3B82F6"/>`;
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="${bg}"/>${bars}</svg>`;
}

function renderClassSvg(code: string, dark: boolean): string {
  const lines = code
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('classDiagram'));
  const bg = dark ? '#0F172A' : '#FFFFFF';
  const boxFill = dark ? '#1E293B' : '#F8FAFC';
  const textFill = dark ? '#F8FAFC' : '#0F172A';
  const classes = new Map<string, string[]>();
  const rels: Array<{ readonly a: string; readonly b: string; readonly label: string }> = [];
  for (const line of lines) {
    const cls = line.match(/^class\s+([A-Za-z0-9_]+)\s*\{([^}]*)\}$/);
    if (cls?.[1]) {
      classes.set(
        cls[1],
        (cls[2] ?? '').split(';').map((s) => s.trim()).filter(Boolean),
      );
      continue;
    }
    const rel = line.match(/^([A-Za-z0-9_]+)\s*-+>\s*([A-Za-z0-9_]+)(?:\s*:\s*(.+))?$/);
    if (rel?.[1] && rel[2]) {
      if (!classes.has(rel[1])) classes.set(rel[1], []);
      if (!classes.has(rel[2])) classes.set(rel[2], []);
      rels.push({ a: rel[1], b: rel[2], label: (rel[3] ?? '').trim() });
    }
  }
  const names = Array.from(classes.keys());
  if (names.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="760" height="320" viewBox="0 0 760 320"><rect width="100%" height="100%" fill="${bg}"/><text x="380" y="160" text-anchor="middle" fill="#94A3B8" font-family="sans-serif" font-size="14">Type: class User { id; name() } and User -&gt; Order</text></svg>`;
  }
  const width = Math.max(760, names.length * 240 + 60);
  const height = 360;
  const pos = new Map<string, number>();
  names.forEach((n, i) => pos.set(n, 120 + i * 240));
  const relSvgs = rels
    .map((r) => {
      const x1 = pos.get(r.a)!;
      const x2 = pos.get(r.b)!;
      return `<line x1="${x1}" y1="150" x2="${x2}" y2="150" stroke="#6366F1" stroke-width="2"/><text x="${(x1 + x2) / 2}" y="138" text-anchor="middle" font-family="sans-serif" font-size="11" fill="#6366F1">${escapeSvg(r.label)}</text>`;
    })
    .join('');
  const boxSvgs = names
    .map((n) => {
      const x = pos.get(n)!;
      const members = classes.get(n) ?? [];
      const h = Math.max(80, 48 + members.length * 18);
      const memXml = members
        .map(
          (m, idx) =>
            `<text x="${x - 72}" y="${132 + idx * 18}" font-family="monospace" font-size="11" fill="${textFill}">${escapeSvg(m)}</text>`,
        )
        .join('');
      return `<rect x="${x - 84}" y="90" width="168" height="${h}" rx="6" fill="${boxFill}" stroke="#6366F1" stroke-width="2"/><text x="${x}" y="112" text-anchor="middle" font-family="sans-serif" font-size="13" font-weight="700" fill="${textFill}">${escapeSvg(n)}</text>${memXml}`;
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="${bg}"/>${relSvgs}${boxSvgs}</svg>`;
}

function renderStateSvg(code: string, dark: boolean): string {
  const lines = code
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('stateDiagram'));
  const bg = dark ? '#0F172A' : '#FFFFFF';
  const boxFill = dark ? '#1E293B' : '#EEF2FF';
  const textFill = dark ? '#F8FAFC' : '#1E1B4B';
  const states: string[] = [];
  const transitions: Array<{ readonly from: string; readonly to: string; readonly label: string }> = [];

  for (const line of lines) {
    const m = line.match(/^(.+?)\s*-+>\s*(.+?)(?:\s*:\s*(.+))?$/);
    if (m?.[1] && m[2]) {
      const from = m[1].trim();
      const to = m[2].trim();
      if (!states.includes(from)) states.push(from);
      if (!states.includes(to)) states.push(to);
      transitions.push({ from, to, label: (m[3] ?? '').trim() });
    }
  }
  if (states.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="760" height="320" viewBox="0 0 760 320"><rect width="100%" height="100%" fill="${bg}"/><text x="380" y="160" text-anchor="middle" fill="#94A3B8" font-family="sans-serif" font-size="14">Type transitions like: Idle -&gt; Running : start</text></svg>`;
  }

  const width = Math.max(760, states.length * 210 + 80);
  const height = 320;
  const pos = new Map<string, number>();
  states.forEach((s, i) => pos.set(s, 100 + i * 210));

  const edgeSvgs = transitions
    .map((t) => {
      const x1 = pos.get(t.from)!;
      const x2 = pos.get(t.to)!;
      const mx = (x1 + x2) / 2;
      return `<line x1="${x1}" y1="160" x2="${x2}" y2="160" stroke="#6366F1" stroke-width="2" marker-end="url(#st-arrow)"/>${
        t.label
          ? `<text x="${mx}" y="146" text-anchor="middle" font-family="sans-serif" font-size="11" fill="${textFill}">${escapeSvg(t.label)}</text>`
          : ''
      }`;
    })
    .join('');

  const stateSvgs = states
    .map((s) => {
      const x = pos.get(s)!;
      if (s === '[*]') {
        return `<circle cx="${x}" cy="160" r="14" fill="#6366F1"/>`;
      }
      return `<rect x="${x - 65}" y="136" width="130" height="48" rx="20" fill="${boxFill}" stroke="#6366F1" stroke-width="2"/><text x="${x}" y="164" text-anchor="middle" font-family="sans-serif" font-size="13" font-weight="600" fill="${textFill}">${escapeSvg(s)}</text>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <defs><marker id="st-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#6366F1"/></marker></defs>
    <rect width="100%" height="100%" fill="${bg}"/>${edgeSvgs}${stateSvgs}
  </svg>`;
}

export function renderDiagramToSvg(
  kind: DiagramKind,
  code: string,
  theme: 'light' | 'dark' = 'light',
): string {
  const dark = theme === 'dark';
  let svg: string;
  if (kind === 'sequence') svg = renderSequenceSvg(code);
  else if (kind === 'erd') svg = renderErdSvg(code);
  else if (kind === 'mindmap') svg = renderMindmapSvg(code, dark);
  else if (kind === 'gantt') return renderGanttSvg(code, dark);
  else if (kind === 'class') return renderClassSvg(code, dark);
  else if (kind === 'state') return renderStateSvg(code, dark);
  else svg = renderFlowchartSvg(code);

  if (dark && kind !== 'mindmap') {
    svg = svg
      .replace(/fill="#F8FAFC"/g, 'fill="#1E293B"')
      .replace(/fill="#334155"/g, 'fill="#E2E8F0"')
      .replace(/stroke="#0F172A"/g, 'stroke="#CBD5E1"')
      .replace(/fill="#0F172A"/g, 'fill="#CBD5E1"')
      .replace(/stroke="#475569"/g, 'stroke="#94A3B8"')
      .replace(/fill="#475569"/g, 'fill="#94A3B8"')
      .replace('fill="#FFFFFF"', 'fill="#0F172A"');
  }
  return svg;
}
