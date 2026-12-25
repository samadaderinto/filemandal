import JSZip from 'jszip';
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import {
  type SheetCell,
  type SheetDocument,
  type SheetNumberFormat,
} from '../shared/models';
import { err, ok, type Result, toAppError } from '../shared/result';

export interface RangeStats {
  readonly count: number;
  readonly numericCount: number;
  readonly sum: number;
  readonly avg: number;
  readonly min: number;
  readonly max: number;
}

export function colIndexToLabel(colIndex: number): string {
  let n: number = colIndex + 1;
  let label: string = '';
  while (n > 0) {
    const rem: number = (n - 1) % 26;
    label = String.fromCharCode(65 + rem) + label;
    n = Math.floor((n - 1) / 26);
  }
  return label;
}

export function labelToColIndex(label: string): number {
  let result: number = 0;
  const upper: string = label.toUpperCase();
  for (let i: number = 0; i < upper.length; i += 1) {
    const code: number = upper.charCodeAt(i);
    if (code < 65 || code > 90) return -1;
    result = result * 26 + (code - 64);
  }
  return result - 1;
}

export function cellKey(row: number, col: number): string {
  return `${colIndexToLabel(col)}${row + 1}`;
}

export function parseCellRef(ref: string): { readonly row: number; readonly col: number } | null {
  const match: RegExpMatchArray | null = ref.trim().toUpperCase().match(/^([A-Z]+)(\d+)$/);
  if (!match) return null;
  const colStr: string | undefined = match[1];
  const rowStr: string | undefined = match[2];
  if (!colStr || !rowStr) return null;
  const col: number = labelToColIndex(colStr);
  const row: number = Number(rowStr) - 1;
  if (col < 0 || row < 0 || !Number.isInteger(row)) return null;
  return { row, col };
}

export function expandRange(startRef: string, endRef: string): ReadonlyArray<string> {
  const start = parseCellRef(startRef);
  const end = parseCellRef(endRef);
  if (!start || !end) return [];
  const minR: number = Math.min(start.row, end.row);
  const maxR: number = Math.max(start.row, end.row);
  const minC: number = Math.min(start.col, end.col);
  const maxC: number = Math.max(start.col, end.col);
  const keys: string[] = [];
  for (let r: number = minR; r <= maxR; r += 1) {
    for (let c: number = minC; c <= maxC; c += 1) {
      keys.push(cellKey(r, c));
    }
  }
  return keys;
}

function splitTopLevelArgs(argList: string): ReadonlyArray<string> {
  const args: string[] = [];
  let current: string = '';
  let depth: number = 0;
  let inQuotes: boolean = false;

  for (let i: number = 0; i < argList.length; i += 1) {
    const ch: string | undefined = argList[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      current += ch;
    } else if (!inQuotes && ch === '(') {
      depth += 1;
      current += ch;
    } else if (!inQuotes && ch === ')') {
      depth = Math.max(0, depth - 1);
      current += ch;
    } else if (!inQuotes && depth === 0 && ch === ',') {
      args.push(current.trim());
      current = '';
    } else if (ch !== undefined) {
      current += ch;
    }
  }
  if (current.trim().length > 0) {
    args.push(current.trim());
  }
  return args;
}

function stripOuterQuotes(value: string): string {
  const trimmed: string = value.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function evaluateArithmetic(expr: string): number {
  let pos: number = 0;
  const clean: string = expr.replace(/\s+/g, '');

  const parseExpression = (): number => {
    let val: number = parseTerm();
    while (pos < clean.length && (clean[pos] === '+' || clean[pos] === '-')) {
      const op: string | undefined = clean[pos];
      pos += 1;
      const right: number = parseTerm();
      val = op === '+' ? val + right : val - right;
    }
    return val;
  };

  const parseTerm = (): number => {
    let val: number = parseFactor();
    while (pos < clean.length && (clean[pos] === '*' || clean[pos] === '/')) {
      const op: string | undefined = clean[pos];
      pos += 1;
      const right: number = parseFactor();
      if (op === '*') {
        val *= right;
      } else {
        if (right === 0) throw new Error('DIV0');
        val /= right;
      }
    }
    return val;
  };

  const parseFactor = (): number => {
    if (clean[pos] === '-') {
      pos += 1;
      return -parseFactor();
    }
    if (clean[pos] === '+') {
      pos += 1;
      return parseFactor();
    }
    if (clean[pos] === '(') {
      pos += 1;
      const inner: number = parseExpression();
      if (clean[pos] !== ')') throw new Error('SYNTAX');
      pos += 1;
      return inner;
    }
    const start: number = pos;
    while (pos < clean.length && /[0-9.]/.test(clean[pos] ?? '')) {
      pos += 1;
    }
    if (pos === start) throw new Error('SYNTAX');
    const num: number = Number(clean.slice(start, pos));
    if (Number.isNaN(num)) throw new Error('SYNTAX');
    return num;
  };

  const result: number = parseExpression();
  if (pos !== clean.length) throw new Error('SYNTAX');
  return result;
}

function resolveArgToScalar(
  arg: string,
  cells: Readonly<Record<string, SheetCell>>,
  visited: Set<string>,
): string {
  const trimmed: string = arg.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    return trimmed.slice(1, -1);
  }
  if (/^[A-Za-z]+\d+$/.test(trimmed)) {
    return evaluateCellDisplay(trimmed.toUpperCase(), cells, visited);
  }
  if (/^[A-Za-z]+\(.*\)$/.test(trimmed)) {
    const inlineKey: string = `__inline_${visited.size}`;
    return evaluateCellDisplay(
      inlineKey,
      { ...cells, [inlineKey]: { raw: `=${trimmed}` } },
      visited,
    );
  }
  return trimmed;
}

function getValuesForArgs(
  argList: string,
  cells: Readonly<Record<string, SheetCell>>,
  visited: Set<string>,
): { readonly numbers: ReadonlyArray<number>; readonly nonEmptyCount: number; readonly hasCycle: boolean } {
  const numbers: number[] = [];
  let nonEmptyCount: number = 0;
  let hasCycle: boolean = false;

  for (const part of splitTopLevelArgs(argList)) {
    if (part.includes(':')) {
      const bounds: string[] = part.split(':');
      const start: string | undefined = bounds[0];
      const end: string | undefined = bounds[1];
      if (!start || !end) continue;
      for (const k of expandRange(start, end)) {
        const valStr: string = evaluateCellDisplay(k, cells, visited);
        if (valStr === '#CYCLE!') hasCycle = true;
        if (valStr.trim().length > 0) nonEmptyCount += 1;
        const n: number = Number(valStr);
        if (valStr !== '' && !Number.isNaN(n)) {
          numbers.push(n);
        }
      }
    } else if (/^[A-Za-z]+\d+$/.test(part)) {
      const valStr: string = evaluateCellDisplay(part.toUpperCase(), cells, visited);
      if (valStr === '#CYCLE!') hasCycle = true;
      if (valStr.trim().length > 0) nonEmptyCount += 1;
      const n: number = Number(valStr);
      if (valStr !== '' && !Number.isNaN(n)) {
        numbers.push(n);
      }
    } else {
      const scalar: string = stripOuterQuotes(part);
      if (scalar.length > 0) nonEmptyCount += 1;
      const n: number = Number(scalar);
      if (!Number.isNaN(n)) {
        numbers.push(n);
      }
    }
  }
  return { numbers, nonEmptyCount, hasCycle };
}

function evaluateCondition(
  cond: string,
  cells: Readonly<Record<string, SheetCell>>,
  visited: Set<string>,
): boolean {
  const ops: ReadonlyArray<string> = ['>=', '<=', '!=', '<>', '=', '>', '<'];
  for (const op of ops) {
    const idx: number = cond.indexOf(op);
    if (idx > 0) {
      const leftStr: string = resolveArgToScalar(cond.slice(0, idx), cells, visited);
      const rightStr: string = resolveArgToScalar(cond.slice(idx + op.length), cells, visited);
      const leftNum: number = Number(leftStr);
      const rightNum: number = Number(rightStr);
      const bothNum: boolean = leftStr !== '' && rightStr !== '' && !Number.isNaN(leftNum) && !Number.isNaN(rightNum);

      if (op === '=') return bothNum ? leftNum === rightNum : leftStr === rightStr;
      if (op === '!=' || op === '<>') return bothNum ? leftNum !== rightNum : leftStr !== rightStr;
      if (op === '>') return bothNum ? leftNum > rightNum : leftStr > rightStr;
      if (op === '<') return bothNum ? leftNum < rightNum : leftStr < rightStr;
      if (op === '>=') return bothNum ? leftNum >= rightNum : leftStr >= rightStr;
      if (op === '<=') return bothNum ? leftNum <= rightNum : leftStr <= rightStr;
    }
  }
  const val: string = resolveArgToScalar(cond, cells, visited);
  return val.toLowerCase() === 'true' || (Number(val) !== 0 && !Number.isNaN(Number(val)));
}

export function extractHyperlink(
  cell: SheetCell | undefined,
  cells: Readonly<Record<string, SheetCell>>,
): string | null {
  if (!cell) return null;
  if (cell.href && cell.href.trim().length > 0) return cell.href.trim();
  const raw: string = cell.raw.trim();
  const match: RegExpMatchArray | null = raw.match(/^=HYPERLINK\((.*)\)$/i);
  if (match?.[1]) {
    const args: ReadonlyArray<string> = splitTopLevelArgs(match[1]);
    if (args[0]) {
      return resolveArgToScalar(args[0], cells, new Set<string>());
    }
  }
  if (/^https?:\/\/\S+$/i.test(raw)) {
    return raw;
  }
  return null;
}

export function formatCellValue(value: string, format: SheetNumberFormat | undefined): string {
  if (!format || format === 'plain' || value === '' || value.startsWith('#')) return value;
  const num: number = Number(value);
  if (Number.isNaN(num)) return value;
  if (format === 'currency') return `$${num.toFixed(2)}`;
  if (format === 'percent') return `${(num * 100).toFixed(1)}%`;
  if (format === 'decimal') return num.toFixed(2);
  return value;
}

export function evaluateCellDisplay(
  key: string,
  cells: Readonly<Record<string, SheetCell>>,
  visited: Set<string> = new Set<string>(),
  namedRanges?: Readonly<Record<string, string>>,
): string {
  const cell: SheetCell | undefined = cells[key];
  if (!cell) return '';
  let raw: string = cell.raw.trim();
  if (!raw.startsWith('=')) return cell.raw;

  if (namedRanges) {
    for (const [name, rangeRef] of Object.entries(namedRanges)) {
      if (name.trim().length > 0) {
        const escaped: string = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        raw = raw.replace(new RegExp(`\\b${escaped}\\b`, 'g'), rangeRef);
      }
    }
  }

  if (visited.has(key)) return '#CYCLE!';
  const nextVisited: Set<string> = new Set<string>(visited);
  nextVisited.add(key);

  const formula: string = raw.slice(1).trim();

  if (/^TODAY\(\)$/i.test(formula)) {
    return new Date().toISOString().slice(0, 10);
  }
  if (/^NOW\(\)$/i.test(formula)) {
    return new Date().toLocaleString();
  }

  const fnMatch: RegExpMatchArray | null = formula.match(/^([A-Za-z]+)\((.*)\)$/);
  if (fnMatch) {
    const fnName: string = (fnMatch[1] ?? '').toUpperCase();
    const argStr: string = fnMatch[2] ?? '';
    const args: ReadonlyArray<string> = splitTopLevelArgs(argStr);

    if (fnName === 'SPARKLINE') {
      const bounds = (args[0] ?? '').split(':').map((s) => s.trim());
      const keys = bounds[0] && bounds[1] ? expandRange(bounds[0], bounds[1]) : [];
      const vals: number[] = [];
      for (const k of keys) {
        const n = Number(evaluateCellDisplay(k, cells, nextVisited));
        if (!Number.isNaN(n)) vals.push(n);
      }
      return `__SPARK__:${vals.join(',')}`;
    }
    if (fnName === 'HYPERLINK') {
      const labelArg: string | undefined = args[1] ?? args[0];
      return labelArg ? resolveArgToScalar(labelArg, cells, nextVisited) : '';
    }
    if (fnName === 'IF' && args.length >= 2) {
      const condResult: boolean = evaluateCondition(args[0] ?? '', cells, nextVisited);
      const branch: string = condResult ? (args[1] ?? '') : (args[2] ?? '');
      return resolveArgToScalar(branch, cells, nextVisited);
    }
    if (fnName === 'CONCAT') {
      return args.map((a: string) => resolveArgToScalar(a, cells, nextVisited)).join('');
    }
    if (fnName === 'UPPER') return resolveArgToScalar(args[0] ?? '', cells, nextVisited).toUpperCase();
    if (fnName === 'LOWER') return resolveArgToScalar(args[0] ?? '', cells, nextVisited).toLowerCase();
    if (fnName === 'TRIM') return resolveArgToScalar(args[0] ?? '', cells, nextVisited).trim();
    if (fnName === 'LEN') return String(resolveArgToScalar(args[0] ?? '', cells, nextVisited).length);
    if (fnName === 'LEFT') {
      const txt: string = resolveArgToScalar(args[0] ?? '', cells, nextVisited);
      const count: number = Math.max(0, Math.floor(Number(resolveArgToScalar(args[1] ?? '1', cells, nextVisited)) || 0));
      return txt.slice(0, count);
    }
    if (fnName === 'RIGHT') {
      const txt: string = resolveArgToScalar(args[0] ?? '', cells, nextVisited);
      const count: number = Math.max(0, Math.floor(Number(resolveArgToScalar(args[1] ?? '1', cells, nextVisited)) || 0));
      return count === 0 ? '' : txt.slice(-count);
    }
    if (fnName === 'MID' && args.length >= 3) {
      const txt: string = resolveArgToScalar(args[0] ?? '', cells, nextVisited);
      const start1: number = Math.max(1, Math.floor(Number(resolveArgToScalar(args[1] ?? '1', cells, nextVisited)) || 1));
      const len: number = Math.max(0, Math.floor(Number(resolveArgToScalar(args[2] ?? '0', cells, nextVisited)) || 0));
      return txt.slice(start1 - 1, start1 - 1 + len);
    }
    if (fnName === 'ABS') {
      const n: number = Number(resolveArgToScalar(args[0] ?? '', cells, nextVisited));
      return Number.isNaN(n) ? '#VALUE!' : String(Math.abs(n));
    }
    if (fnName === 'SQRT') {
      const n: number = Number(resolveArgToScalar(args[0] ?? '', cells, nextVisited));
      return Number.isNaN(n) || n < 0 ? '#NUM!' : String(Math.sqrt(n));
    }
    if (fnName === 'POWER' && args.length >= 2) {
      const base: number = Number(resolveArgToScalar(args[0] ?? '', cells, nextVisited));
      const exp: number = Number(resolveArgToScalar(args[1] ?? '', cells, nextVisited));
      return Number.isNaN(base) || Number.isNaN(exp) ? '#VALUE!' : String(Math.pow(base, exp));
    }
    if (fnName === 'DATE' && args.length >= 3) {
      const y: number = Math.floor(Number(resolveArgToScalar(args[0] ?? '', cells, nextVisited)));
      const m: number = Math.floor(Number(resolveArgToScalar(args[1] ?? '', cells, nextVisited)));
      const d: number = Math.floor(Number(resolveArgToScalar(args[2] ?? '', cells, nextVisited)));
      if (Number.isNaN(y) || Number.isNaN(m) || Number.isNaN(d)) return '#VALUE!';
      return new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
    }
    if (fnName === 'PMT' && args.length >= 3) {
      const rate: number = Number(resolveArgToScalar(args[0] ?? '', cells, nextVisited));
      const nper: number = Number(resolveArgToScalar(args[1] ?? '', cells, nextVisited));
      const pv: number = Number(resolveArgToScalar(args[2] ?? '', cells, nextVisited));
      if (Number.isNaN(rate) || Number.isNaN(nper) || Number.isNaN(pv) || nper <= 0) return '#VALUE!';
      if (rate === 0) return String((-pv / nper).toFixed(2));
      const pmt: number = -(pv * rate) / (1 - Math.pow(1 + rate, -nper));
      return String(pmt.toFixed(2));
    }
    if (fnName === 'IFS' && args.length >= 2) {
      for (let i: number = 0; i + 1 < args.length; i += 2) {
        if (evaluateCondition(args[i] ?? '', cells, nextVisited)) {
          return resolveArgToScalar(args[i + 1] ?? '', cells, nextVisited);
        }
      }
      return '#N/A';
    }
    if (fnName === 'XLOOKUP' && args.length >= 3) {
      const lookupVal: string = resolveArgToScalar(args[0] ?? '', cells, nextVisited);
      const b1: string[] = (args[1] ?? '').split(':');
      const b2: string[] = (args[2] ?? '').split(':');
      if (b1.length === 2 && b1[0] && b1[1] && b2.length === 2 && b2[0] && b2[1]) {
        const lKeys = expandRange(b1[0], b1[1]);
        const rKeys = expandRange(b2[0], b2[1]);
        for (let i: number = 0; i < lKeys.length; i += 1) {
          const lk: string | undefined = lKeys[i];
          if (lk && evaluateCellDisplay(lk, cells, nextVisited, namedRanges) === lookupVal) {
            const rk: string | undefined = rKeys[i];
            return rk ? evaluateCellDisplay(rk, cells, nextVisited, namedRanges) : '#N/A';
          }
        }
      }
      return args[3] ? resolveArgToScalar(args[3], cells, nextVisited) : '#N/A';
    }
    if (fnName === 'MATCH' && args.length >= 2) {
      const lookupVal: string = resolveArgToScalar(args[0] ?? '', cells, nextVisited);
      const b1: string[] = (args[1] ?? '').split(':');
      if (b1.length === 2 && b1[0] && b1[1]) {
        const lKeys = expandRange(b1[0], b1[1]);
        for (let i: number = 0; i < lKeys.length; i += 1) {
          const lk: string | undefined = lKeys[i];
          if (lk && evaluateCellDisplay(lk, cells, nextVisited, namedRanges) === lookupVal) {
            return String(i + 1);
          }
        }
      }
      return '#N/A';
    }
    if (fnName === 'INDEX' && args.length >= 2) {
      const b1: string[] = (args[0] ?? '').split(':');
      const rowNum: number = Math.max(1, Math.floor(Number(resolveArgToScalar(args[1] ?? '1', cells, nextVisited)) || 1));
      const colNum: number = Math.max(1, Math.floor(Number(resolveArgToScalar(args[2] ?? '1', cells, nextVisited)) || 1));
      if (b1.length === 2 && b1[0] && b1[1]) {
        const startRef = parseCellRef(b1[0]);
        const endRef = parseCellRef(b1[1]);
        if (startRef && endRef) {
          const targetKey: string = cellKey(startRef.row + rowNum - 1, startRef.col + colNum - 1);
          return evaluateCellDisplay(targetKey, cells, nextVisited, namedRanges);
        }
      }
      return '#REF!';
    }

    if (fnName === 'COUNTIF' && args.length >= 2) {
      const rangeStr: string = args[0] ?? '';
      const criteria: string = resolveArgToScalar(args[1] ?? '', cells, nextVisited);
      const bounds: string[] = rangeStr.split(':');
      if (bounds.length !== 2 || !bounds[0] || !bounds[1]) return '0';
      const keys = expandRange(bounds[0], bounds[1]);
      let matched: number = 0;
      for (const k of keys) {
        const v: string = evaluateCellDisplay(k, cells, nextVisited);
        if (criteria.startsWith('>') || criteria.startsWith('<') || criteria.startsWith('=')) {
          if (evaluateCondition(`${v}${criteria}`, cells, nextVisited)) matched += 1;
        } else if (v === criteria) {
          matched += 1;
        }
      }
      return String(matched);
    }

    if (fnName === 'SUMIF' && args.length >= 2) {
      const rangeStr: string = args[0] ?? '';
      const criteria: string = resolveArgToScalar(args[1] ?? '', cells, nextVisited);
      const sumRangeStr: string = args[2] ?? rangeStr;
      const b1: string[] = rangeStr.split(':');
      const b2: string[] = sumRangeStr.split(':');
      if (b1.length !== 2 || !b1[0] || !b1[1] || b2.length !== 2 || !b2[0] || !b2[1]) return '0';
      const critKeys = expandRange(b1[0], b1[1]);
      const sumKeys = expandRange(b2[0], b2[1]);
      let total: number = 0;
      critKeys.forEach((k: string, idx: number) => {
        const v: string = evaluateCellDisplay(k, cells, nextVisited);
        const matches: boolean =
          criteria.startsWith('>') || criteria.startsWith('<') || criteria.startsWith('=')
            ? evaluateCondition(`${v}${criteria}`, cells, nextVisited)
            : v === criteria;
        if (matches) {
          const targetKey: string | undefined = sumKeys[idx];
          if (targetKey) {
            const num: number = Number(evaluateCellDisplay(targetKey, cells, nextVisited));
            if (!Number.isNaN(num)) total += num;
          }
        }
      });
      return String(total);
    }

    if (fnName === 'COUNTIFS' && args.length >= 2) {
      const pairs: Array<{ readonly keys: ReadonlyArray<string>; readonly crit: string }> = [];
      for (let i: number = 0; i + 1 < args.length; i += 2) {
        const b: string[] = (args[i] ?? '').split(':');
        if (b.length !== 2 || !b[0] || !b[1]) return '0';
        pairs.push({
          keys: expandRange(b[0], b[1]),
          crit: resolveArgToScalar(args[i + 1] ?? '', cells, nextVisited),
        });
      }
      const len: number = pairs[0]?.keys.length ?? 0;
      let matched: number = 0;
      for (let idx: number = 0; idx < len; idx += 1) {
        const allMatch: boolean = pairs.every((p) => {
          const k: string | undefined = p.keys[idx];
          if (!k) return false;
          const v: string = evaluateCellDisplay(k, cells, nextVisited);
          return p.crit.startsWith('>') || p.crit.startsWith('<') || p.crit.startsWith('=')
            ? evaluateCondition(`${v}${p.crit}`, cells, nextVisited)
            : v === p.crit;
        });
        if (allMatch) matched += 1;
      }
      return String(matched);
    }

    if (fnName === 'SUMIFS' && args.length >= 3) {
      const sumB: string[] = (args[0] ?? '').split(':');
      if (sumB.length !== 2 || !sumB[0] || !sumB[1]) return '0';
      const sumKeys = expandRange(sumB[0], sumB[1]);
      const pairs: Array<{ readonly keys: ReadonlyArray<string>; readonly crit: string }> = [];
      for (let i: number = 1; i + 1 < args.length; i += 2) {
        const b: string[] = (args[i] ?? '').split(':');
        if (b.length !== 2 || !b[0] || !b[1]) return '0';
        pairs.push({
          keys: expandRange(b[0], b[1]),
          crit: resolveArgToScalar(args[i + 1] ?? '', cells, nextVisited),
        });
      }
      let total: number = 0;
      for (let idx: number = 0; idx < sumKeys.length; idx += 1) {
        const allMatch: boolean = pairs.every((p) => {
          const k: string | undefined = p.keys[idx];
          if (!k) return false;
          const v: string = evaluateCellDisplay(k, cells, nextVisited);
          return p.crit.startsWith('>') || p.crit.startsWith('<') || p.crit.startsWith('=')
            ? evaluateCondition(`${v}${p.crit}`, cells, nextVisited)
            : v === p.crit;
        });
        if (allMatch) {
          const sk: string | undefined = sumKeys[idx];
          if (sk) {
            const num: number = Number(evaluateCellDisplay(sk, cells, nextVisited));
            if (!Number.isNaN(num)) total += num;
          }
        }
      }
      return String(total);
    }

    if (fnName === 'SPARKLINE' && args.length >= 1) {
      const vals = getValuesForArgs(args[0] ?? '', cells, nextVisited);
      return vals.numbers.length > 0 ? `__SPARK__:${vals.numbers.join(',')}` : '';
    }

    if (fnName === 'VLOOKUP' && args.length >= 3) {
      const lookupVal: string = resolveArgToScalar(args[0] ?? '', cells, nextVisited);
      const rangeStr: string = args[1] ?? '';
      const colOffset: number = Number(resolveArgToScalar(args[2] ?? '1', cells, nextVisited));
      const bounds: string[] = rangeStr.split(':');
      if (bounds.length !== 2 || !bounds[0] || !bounds[1] || colOffset < 1) return '#ERR!';
      const startRef = parseCellRef(bounds[0]);
      const endRef = parseCellRef(bounds[1]);
      if (!startRef || !endRef) return '#ERR!';
      for (let r: number = startRef.row; r <= endRef.row; r += 1) {
        const keyVal: string = evaluateCellDisplay(cellKey(r, startRef.col), cells, nextVisited);
        if (keyVal === lookupVal) {
          const targetCol: number = startRef.col + colOffset - 1;
          if (targetCol > endRef.col) return '#ERR!';
          return evaluateCellDisplay(cellKey(r, targetCol), cells, nextVisited);
        }
      }
      return '#N/A';
    }

    if (fnName === 'ROUND' || fnName === 'ABS' || fnName === 'SQRT' || fnName === 'POWER') {
      const n1: number = Number(resolveArgToScalar(args[0] ?? '', cells, nextVisited));
      if (Number.isNaN(n1)) return '#ERR!';
      if (fnName === 'ABS') return String(Math.abs(n1));
      if (fnName === 'SQRT') return n1 < 0 ? '#ERR!' : String(Math.sqrt(n1));
      if (fnName === 'ROUND') {
        const digits: number = Number(resolveArgToScalar(args[1] ?? '0', cells, nextVisited)) || 0;
        return n1.toFixed(Math.max(0, Math.min(8, digits)));
      }
      if (fnName === 'POWER') {
        const exp: number = Number(resolveArgToScalar(args[1] ?? '1', cells, nextVisited));
        return Number.isNaN(exp) ? '#ERR!' : String(Math.pow(n1, exp));
      }
    }

    if (
      fnName === 'SUM' ||
      fnName === 'AVG' ||
      fnName === 'AVERAGE' ||
      fnName === 'MIN' ||
      fnName === 'MAX' ||
      fnName === 'COUNT' ||
      fnName === 'COUNTA' ||
      fnName === 'MEDIAN' ||
      fnName === 'PRODUCT'
    ) {
      const { numbers, nonEmptyCount, hasCycle } = getValuesForArgs(argStr, cells, nextVisited);
      if (hasCycle) return '#CYCLE!';
      if (fnName === 'COUNT') return String(numbers.length);
      if (fnName === 'COUNTA') return String(nonEmptyCount);
      if (numbers.length === 0) return '0';
      if (fnName === 'SUM') return String(numbers.reduce((a: number, b: number) => a + b, 0));
      if (fnName === 'PRODUCT') return String(numbers.reduce((a: number, b: number) => a * b, 1));
      if (fnName === 'AVG' || fnName === 'AVERAGE') {
        return String(numbers.reduce((a: number, b: number) => a + b, 0) / numbers.length);
      }
      if (fnName === 'MIN') return String(Math.min(...numbers));
      if (fnName === 'MAX') return String(Math.max(...numbers));
      if (fnName === 'MEDIAN') {
        const sorted: number[] = [...numbers].sort((a: number, b: number) => a - b);
        const mid: number = Math.floor(sorted.length / 2);
        if (sorted.length % 2 === 0) {
          return String(((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2);
        }
        return String(sorted[mid] ?? 0);
      }
    }
  }

  let foundCycle: boolean = false;
  const substituted: string = formula.replace(/[A-Za-z]+\d+/g, (ref: string): string => {
    const val: string = evaluateCellDisplay(ref.toUpperCase(), cells, nextVisited);
    if (val === '#CYCLE!') {
      foundCycle = true;
      return '0';
    }
    if (val === '#DIV/0!' || val === '#ERR!') return 'NaN';
    if (val === '') return '0';
    const num: number = Number(val);
    return Number.isNaN(num) ? 'NaN' : String(num);
  });

  if (foundCycle) return '#CYCLE!';

  try {
    const result: number = evaluateArithmetic(substituted);
    return Number.isInteger(result) ? String(result) : String(Number(result.toFixed(6)));
  } catch (error: unknown) {
    if (error instanceof Error && error.message === 'DIV0') return '#DIV/0!';
    return '#ERR!';
  }
}

export function computeRangeStats(
  keys: ReadonlyArray<string>,
  cells: Readonly<Record<string, SheetCell>>,
): RangeStats {
  const nums: number[] = [];
  let count: number = 0;

  for (const key of keys) {
    const val: string = evaluateCellDisplay(key, cells);
    if (val.trim().length > 0) count += 1;
    const n: number = Number(val);
    if (val !== '' && !Number.isNaN(n)) {
      nums.push(n);
    }
  }

  if (nums.length === 0) {
    return { count, numericCount: 0, sum: 0, avg: 0, min: 0, max: 0 };
  }

  const sum: number = nums.reduce((a: number, b: number) => a + b, 0);
  return {
    count,
    numericCount: nums.length,
    sum,
    avg: sum / nums.length,
    min: Math.min(...nums),
    max: Math.max(...nums),
  };
}

export function removeDuplicateSheetRows(
  cells: Readonly<Record<string, SheetCell>>,
  rowCount: number,
  colCount: number,
  keyColumn: number,
): Readonly<Record<string, SheetCell>> {
  const seen: Set<string> = new Set();
  const nextCells: Record<string, SheetCell> = {};
  let target: number = 0;
  for (let row: number = 0; row < rowCount; row += 1) {
    const key: string = cells[cellKey(row, keyColumn)]?.raw ?? '';
    // The first row is the header. Blank keys do not identify duplicates.
    if (row > 0 && key !== '') {
      if (seen.has(key)) continue;
      seen.add(key);
    }
    for (let col: number = 0; col < colCount; col += 1) {
      const cell: SheetCell | undefined = cells[cellKey(row, col)];
      if (cell) nextCells[cellKey(target, col)] = cell;
    }
    target += 1;
  }
  return nextCells;
}

export function sortSheetRowsByColumn(
  cells: Readonly<Record<string, SheetCell>>,
  rowCount: number,
  colCount: number,
  sortCol: number,
  direction: 'asc' | 'desc',
  skipFirstRow: boolean = true,
): Readonly<Record<string, SheetCell>> {
  const startRow: number = skipFirstRow ? 1 : 0;
  const rows: Array<ReadonlyArray<{ readonly col: number; readonly cell: SheetCell }>> = [];
  const stationaryRows: Set<number> = new Set();
  const nextCells: Record<string, SheetCell> = {};

  for (let r: number = startRow; r < rowCount; r += 1) {
    const rowCells: Array<{ readonly col: number; readonly cell: SheetCell }> = [];
    let hasContent: boolean = false;
    for (let c: number = 0; c < colCount; c += 1) {
      const cell: SheetCell | undefined = cells[cellKey(r, c)];
      if (!cell) continue;
      rowCells.push({ col: c, cell });
      if (cell.raw.trim().length > 0) hasContent = true;
    }
    if (hasContent) rows.push(rowCells);
    else if (rowCells.some((item: typeof rowCells[number]): boolean => Object.keys(item.cell).length > 1)) {
      stationaryRows.add(r);
      for (const item of rowCells) nextCells[cellKey(r, item.col)] = item.cell;
    }
  }

  rows.sort((a, b) => {
    const aRaw: string = a.find((x) => x.col === sortCol)?.cell.raw ?? '';
    const bRaw: string = b.find((x) => x.col === sortCol)?.cell.raw ?? '';
    const aCell: string = aRaw.trim() ? aRaw : '';
    const bCell: string = bRaw.trim() ? bRaw : '';
    const aNum: number = Number(aCell);
    const bNum: number = Number(bCell);
    const cmp: number =
      aCell !== '' && bCell !== '' && !Number.isNaN(aNum) && !Number.isNaN(bNum)
        ? aNum - bNum
        : aCell.localeCompare(bCell);
    return direction === 'asc' ? cmp : -cmp;
  });

  if (skipFirstRow) {
    for (let c: number = 0; c < colCount; c += 1) {
      const header: SheetCell | undefined = cells[cellKey(0, c)];
      if (header) nextCells[cellKey(0, c)] = header;
    }
  }

  let targetRow: number = startRow;
  for (const rowItems of rows) {
    while (stationaryRows.has(targetRow)) targetRow += 1;
    for (const item of rowItems) {
      nextCells[cellKey(targetRow, item.col)] = item.cell;
    }
    targetRow += 1;
  }

  return nextCells;
}

export function sheetToCsv(doc: SheetDocument): string {
  const rows: string[] = [];
  for (let r: number = 0; r < doc.rowCount; r += 1) {
    const cols: string[] = [];
    for (let c: number = 0; c < doc.colCount; c += 1) {
      const val: string = evaluateCellDisplay(cellKey(r, c), doc.cells);
      const escaped: string =
        val.includes(',') || val.includes('"') || val.includes('\n')
          ? `"${val.replace(/"/g, '""')}"`
          : val;
      cols.push(escaped);
    }
    rows.push(cols.join(','));
  }
  return rows.join('\n');
}

export function csvToSheet(title: string, csvText: string): SheetDocument {
  const lines: string[] = csvText.replace(/\r\n/g, '\n').split('\n');
  const cells: Record<string, SheetCell> = {};
  let maxCols: number = 12;

  lines.forEach((line: string, r: number) => {
    const values: string[] = [];
    let current: string = '';
    let inQuotes: boolean = false;
    for (let i: number = 0; i < line.length; i += 1) {
      const ch: string | undefined = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        values.push(current);
        current = '';
      } else if (ch !== undefined) {
        current += ch;
      }
    }
    values.push(current);
    maxCols = Math.max(maxCols, values.length);
    values.forEach((val: string, c: number) => {
      if (val.length > 0) {
        cells[cellKey(r, c)] = { raw: val };
      }
    });
  });

  return {
    id: `sheet-${Date.now()}`,
    title: title || 'Imported Sheet',
    rowCount: Math.max(30, lines.length),
    colCount: maxCols,
    cells,
    updatedAt: Date.now(),
  };
}

export async function sheetToPdf(doc: SheetDocument): Promise<Result<Uint8Array>> {
  try {
    const pdf: PDFDocument = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const boldFont = await pdf.embedFont(StandardFonts.HelveticaBold);
    const page = pdf.addPage([841.89, 595.28]);
    const margin: number = 40;
    let y: number = 550;

    page.drawText(doc.title || 'Spreadsheet', {
      x: margin,
      y,
      size: 16,
      font: boldFont,
      color: rgb(0.08, 0.1, 0.16),
    });
    y -= 28;

    const visibleCols: number = Math.min(doc.colCount, 10);
    const colWidth: number = (841.89 - margin * 2) / visibleCols;

    for (let r: number = 0; r < Math.min(doc.rowCount, 24); r += 1) {
      let hasAny: boolean = false;
      for (let c: number = 0; c < visibleCols; c += 1) {
        if (doc.cells[cellKey(r, c)]?.raw) hasAny = true;
      }
      if (!hasAny && r > 5) continue;
      if (y < 40) break;

      for (let c: number = 0; c < visibleCols; c += 1) {
        const key: string = cellKey(r, c);
        const cell = doc.cells[key];
        const val: string = formatCellValue(
          evaluateCellDisplay(key, doc.cells),
          cell?.numberFormat,
        );
        const isBold: boolean = cell?.bold ?? false;
        page.drawText(val.slice(0, 16), {
          x: margin + c * colWidth,
          y,
          size: 9.5,
          font: isBold ? boldFont : font,
          color: rgb(0.15, 0.18, 0.25),
        });
      }
      y -= 18;
    }

    const bytes: Uint8Array = await pdf.save();
    return ok(bytes);
  } catch (error: unknown) {
    return err(toAppError(error, 'CONVERSION_FAILED', 'Failed to export sheet to PDF.'));
  }
}

export function shiftFormulaReferences(
  raw: string,
  rowDelta: number,
  colDelta: number,
): string {
  if (!raw.trim().startsWith('=')) return raw;
  return raw.replace(/\b([A-Za-z]+)(\d+)\b/g, (full: string, colStr: string, rowStr: string): string => {
    const col: number = labelToColIndex(colStr);
    const row: number = Number(rowStr) - 1;
    if (col < 0 || row < 0) return full;
    const nextRow: number = Math.max(0, row + rowDelta);
    const nextCol: number = Math.max(0, col + colDelta);
    return cellKey(nextRow, nextCol);
  });
}

export interface SheetTemplate {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly title: string;
  readonly cells: Readonly<Record<string, SheetCell>>;
}

export const SHEET_TEMPLATES: ReadonlyArray<SheetTemplate> = [
  {
    id: 'budget',
    name: 'Monthly Budget',
    description: 'Track income, expenses, and remaining balance.',
    title: 'Monthly Budget',
    cells: {
      A1: { raw: 'Category', bold: true, bgColor: '#E2E8F0' },
      B1: { raw: 'Planned', bold: true, align: 'right', bgColor: '#E2E8F0' },
      C1: { raw: 'Actual', bold: true, align: 'right', bgColor: '#E2E8F0' },
      D1: { raw: 'Diff', bold: true, align: 'right', bgColor: '#E2E8F0' },
      A2: { raw: 'Housing' },
      B2: { raw: '1200', align: 'right', numberFormat: 'currency' },
      C2: { raw: '1200', align: 'right', numberFormat: 'currency' },
      D2: { raw: '=B2-C2', align: 'right', numberFormat: 'currency' },
      A3: { raw: 'Groceries' },
      B3: { raw: '450', align: 'right', numberFormat: 'currency' },
      C3: { raw: '390', align: 'right', numberFormat: 'currency' },
      D3: { raw: '=B3-C3', align: 'right', numberFormat: 'currency' },
      A4: { raw: 'Total', bold: true },
      B4: { raw: '=SUM(B2:B3)', bold: true, align: 'right', numberFormat: 'currency' },
      C4: { raw: '=SUM(C2:C3)', bold: true, align: 'right', numberFormat: 'currency' },
      D4: { raw: '=SUM(D2:D3)', bold: true, align: 'right', numberFormat: 'currency' },
    },
  },
  {
    id: 'invoice',
    name: 'Client Invoice',
    description: 'Itemized billable hours/units with tax & total.',
    title: 'Client Invoice',
    cells: {
      A1: { raw: 'Description', bold: true, bgColor: '#DBEAFE' },
      B1: { raw: 'Qty', bold: true, align: 'right', bgColor: '#DBEAFE' },
      C1: { raw: 'Rate', bold: true, align: 'right', bgColor: '#DBEAFE' },
      D1: { raw: 'Amount', bold: true, align: 'right', bgColor: '#DBEAFE' },
      A2: { raw: 'Design & Architecture' },
      B2: { raw: '10', align: 'right' },
      C2: { raw: '85', align: 'right', numberFormat: 'currency' },
      D2: { raw: '=B2*C2', align: 'right', numberFormat: 'currency' },
      A3: { raw: 'Subtotal', bold: true },
      D3: { raw: '=SUM(D2:D2)', bold: true, align: 'right', numberFormat: 'currency' },
      A4: { raw: 'Tax (10%)', bold: true },
      D4: { raw: '=D3*0.1', align: 'right', numberFormat: 'currency' },
      A5: { raw: 'Total Due', bold: true },
      D5: { raw: '=D3+D4', bold: true, align: 'right', numberFormat: 'currency' },
    },
  },
  {
    id: 'gradebook',
    name: 'Gradebook',
    description: 'Scores, averages, and pass/fail formulas.',
    title: 'Class Gradebook',
    cells: {
      A1: { raw: 'Student', bold: true, bgColor: '#D1FAE5' },
      B1: { raw: 'Midterm', bold: true, align: 'right', bgColor: '#D1FAE5' },
      C1: { raw: 'Final', bold: true, align: 'right', bgColor: '#D1FAE5' },
      D1: { raw: 'Average', bold: true, align: 'right', bgColor: '#D1FAE5' },
      E1: { raw: 'Status', bold: true, bgColor: '#D1FAE5' },
      A2: { raw: 'Alex' },
      B2: { raw: '88', align: 'right' },
      C2: { raw: '92', align: 'right' },
      D2: { raw: '=AVG(B2:C2)', align: 'right' },
      E2: { raw: '=IF(D2>=60, "Pass", "Fail")' },
    },
  },
];

export function insertRowAt(
  cells: Readonly<Record<string, SheetCell>>,
  targetRow: number,
): Readonly<Record<string, SheetCell>> {
  const next: Record<string, SheetCell> = {};
  for (const [k, cell] of Object.entries(cells)) {
    const parsed = parseCellRef(k);
    if (!parsed) continue;
    const newRow: number = parsed.row >= targetRow ? parsed.row + 1 : parsed.row;
    next[cellKey(newRow, parsed.col)] = cell;
  }
  return next;
}

export function deleteRowAt(
  cells: Readonly<Record<string, SheetCell>>,
  targetRow: number,
): Readonly<Record<string, SheetCell>> {
  const next: Record<string, SheetCell> = {};
  for (const [k, cell] of Object.entries(cells)) {
    const parsed = parseCellRef(k);
    if (!parsed || parsed.row === targetRow) continue;
    const newRow: number = parsed.row > targetRow ? parsed.row - 1 : parsed.row;
    next[cellKey(newRow, parsed.col)] = cell;
  }
  return next;
}

export function insertColAt(
  cells: Readonly<Record<string, SheetCell>>,
  targetCol: number,
): Readonly<Record<string, SheetCell>> {
  const next: Record<string, SheetCell> = {};
  for (const [k, cell] of Object.entries(cells)) {
    const parsed = parseCellRef(k);
    if (!parsed) continue;
    const newCol: number = parsed.col >= targetCol ? parsed.col + 1 : parsed.col;
    next[cellKey(parsed.row, newCol)] = cell;
  }
  return next;
}

export function deleteColAt(
  cells: Readonly<Record<string, SheetCell>>,
  targetCol: number,
): Readonly<Record<string, SheetCell>> {
  const next: Record<string, SheetCell> = {};
  for (const [k, cell] of Object.entries(cells)) {
    const parsed = parseCellRef(k);
    if (!parsed || parsed.col === targetCol) continue;
    const newCol: number = parsed.col > targetCol ? parsed.col - 1 : parsed.col;
    next[cellKey(parsed.row, newCol)] = cell;
  }
  return next;
}

export function sheetToHtmlTable(title: string, cells: Readonly<Record<string, SheetCell>>, rowCount: number, colCount: number): string {
  const rows: string[] = [];
  for (let r: number = 0; r < Math.min(rowCount, 40); r += 1) {
    let hasData: boolean = false;
    const tds: string[] = [];
    for (let c: number = 0; c < Math.min(colCount, 12); c += 1) {
      const k: string = cellKey(r, c);
      const cell = cells[k];
      const val: string = formatCellValue(evaluateCellDisplay(k, cells), cell?.numberFormat);
      if (val.length > 0) hasData = true;
      tds.push(
        `<td style="border:1px solid #cbd5e1;padding:6px 10px;font-weight:${cell?.bold ? 700 : 400};text-align:${cell?.align ?? 'left'};background:${cell?.bgColor ?? '#fff'}">${val}</td>`,
      );
    }
    if (hasData || r < 5) rows.push(`<tr>${tds.join('')}</tr>`);
  }
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body style="font-family:sans-serif;padding:24px"><h2>${title}</h2><table style="border-collapse:collapse;width:100%">${rows.join('')}</table></body></html>`;
}

export function computeAutoFitColWidth(
  cells: Readonly<Record<string, SheetCell>>,
  colIndex: number,
  rowCount: number,
): number {
  let maxLen: number = 6;
  for (let r: number = 0; r < rowCount; r += 1) {
    const val: string = evaluateCellDisplay(cellKey(r, colIndex), cells);
    if (val.length > maxLen) maxLen = val.length;
  }
  return Math.max(72, Math.min(360, maxLen * 8 + 24));
}

function escapeXmlSheet(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function sheetToXlsxBytes(doc: SheetDocument): Promise<Result<Uint8Array>> {
  try {
    const zip = new JSZip();
    const tabs = doc.tabs && doc.tabs.length > 0
      ? doc.tabs
      : [{ id: 'tab-1', name: 'Sheet1', rowCount: doc.rowCount, colCount: doc.colCount, cells: doc.cells }];

    zip.file(
      '[Content_Types].xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  ${tabs.map((_t, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('\n  ')}
</Types>`,
    );

    zip.file(
      '_rels/.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`,
    );

    zip.file(
      'xl/_rels/workbook.xml.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${tabs.map((_t, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('\n  ')}
</Relationships>`,
    );

    zip.file(
      'xl/workbook.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    ${tabs.map((t, i) => `<sheet name="${escapeXmlSheet(t.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('\n    ')}
  </sheets>
</workbook>`,
    );

    tabs.forEach((tab, idx) => {
      const rowsXml: string[] = [];
      for (let r: number = 0; r < tab.rowCount; r += 1) {
        const rowCells: string[] = [];
        for (let c: number = 0; c < tab.colCount; c += 1) {
          const k: string = cellKey(r, c);
          const cell: SheetCell | undefined = tab.cells[k];
          if (!cell || cell.raw === '') continue;
          const evaluated: string = evaluateCellDisplay(k, tab.cells, new Set<string>(), doc.namedRanges);
          const num: number = Number(evaluated);
          if (evaluated !== '' && !Number.isNaN(num)) {
            rowCells.push(`<c r="${k}"><v>${num}</v></c>`);
          } else {
            rowCells.push(`<c r="${k}" t="inlineStr"><is><t>${escapeXmlSheet(evaluated)}</t></is></c>`);
          }
        }
        if (rowCells.length > 0) {
          rowsXml.push(`<row r="${r + 1}">${rowCells.join('')}</row>`);
        }
      }
      zip.file(
        `xl/worksheets/sheet${idx + 1}.xml`,
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    ${rowsXml.join('\n    ')}
  </sheetData>
</worksheet>`,
      );
    });

    const bytes: Uint8Array = await zip.generateAsync({ type: 'uint8array' });
    return ok(bytes);
  } catch (error: unknown) {
    return err(toAppError(error, 'CONVERSION_FAILED', 'Failed to export XLSX workbook.'));
  }
}

export function parseSparklineMarker(display: string): ReadonlyArray<number> | null {
  if (!display.startsWith('__SPARK__:')) return null;
  const nums = display
    .slice('__SPARK__:'.length)
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => !Number.isNaN(n));
  return nums.length > 0 ? nums : [];
}

export function sheetsToMarkdownTable(doc: SheetDocument): string {
  let maxRow = 0;
  let maxCol = 0;
  for (const key of Object.keys(doc.cells)) {
    const m = key.match(/^([A-Z]+)(\d+)$/);
    if (!m?.[1] || !m[2]) continue;
    const r = Number(m[2]) - 1;
    let c = 0;
    for (let i = 0; i < m[1].length; i += 1) {
      c = c * 26 + (m[1].charCodeAt(i) - 64);
    }
    c -= 1;
    if (r > maxRow) maxRow = r;
    if (c > maxCol) maxCol = c;
  }
  const rows: string[] = [];
  for (let r = 0; r <= maxRow; r += 1) {
    const vals: string[] = [];
    for (let c = 0; c <= maxCol; c += 1) {
      const k = cellKey(r, c);
      vals.push(evaluateCellDisplay(k, doc.cells, new Set<string>(), doc.namedRanges) || ' ');
    }
    rows.push(`| ${vals.join(' | ')} |`);
    if (r === 0) {
      rows.push(`| ${vals.map(() => '---').join(' | ')} |`);
    }
  }
  return rows.join('\n');
}
