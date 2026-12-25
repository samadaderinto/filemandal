import { type SheetCell } from '../shared/models';
import { colIndexToLabel } from './sheetsEngine';

export type PivotAggregation = 'SUM' | 'COUNT' | 'AVERAGE' | 'MIN' | 'MAX';

export interface PivotConfig {
  readonly rowField: string;
  readonly colField?: string;
  readonly valueField: string;
  readonly agg: PivotAggregation;
}

export interface PivotTableResult {
  readonly headers: ReadonlyArray<string>;
  readonly rows: ReadonlyArray<ReadonlyArray<string>>;
  readonly cells: Record<string, { readonly raw: string }>;
}

export interface ExtractedSheetTable {
  readonly headers: ReadonlyArray<string>;
  readonly records: ReadonlyArray<Readonly<Record<string, string>>>;
}

export function extractSheetTable(
  cells: Readonly<Record<string, SheetCell>>,
  rowCount: number,
  colCount: number,
): ExtractedSheetTable {
  const headers: string[] = [];
  const headerCols: number[] = [];
  for (let c = 0; c < colCount; c += 1) {
    const ref = `${colIndexToLabel(c)}1`;
    const raw: string = (cells[ref]?.raw ?? '').trim();
    if (raw) {
      headers.push(raw);
      headerCols.push(c);
    }
  }
  if (headers.length === 0) {
    return { headers: [], records: [] };
  }

  const records: Array<Record<string, string>> = [];
  for (let r = 2; r <= rowCount; r += 1) {
    const rec: Record<string, string> = {};
    let hasValue = false;
    headerCols.forEach((c: number, idx: number): void => {
      const h: string = headers[idx] ?? '';
      const val: string = (cells[`${colIndexToLabel(c)}${r}`]?.raw ?? '').trim();
      if (val !== '') hasValue = true;
      rec[h] = val;
    });
    if (hasValue) records.push(rec);
  }
  return { headers, records };
}

function aggregateValues(nums: ReadonlyArray<number>, rawCount: number, agg: PivotAggregation): string {
  if (agg === 'COUNT') return String(rawCount);
  if (nums.length === 0) return '0';
  switch (agg) {
    case 'SUM': {
      const total = nums.reduce((a, b) => a + b, 0);
      return String(Math.round(total * 100) / 100);
    }
    case 'AVERAGE': {
      const avg = nums.reduce((a, b) => a + b, 0) / nums.length;
      return String(Math.round(avg * 100) / 100);
    }
    case 'MIN':
      return String(Math.min(...nums));
    case 'MAX':
      return String(Math.max(...nums));
  }
}

export function buildPivotTable(
  records: ReadonlyArray<Readonly<Record<string, string>>>,
  config: PivotConfig,
): PivotTableResult {
  const rowKeys: string[] = [];
  const rowKeySet = new Set<string>();
  const colKeys: string[] = [];
  const colKeySet = new Set<string>();

  const buckets = new Map<string, { nums: number[]; count: number }>();

  for (const rec of records) {
    const rKey: string = (rec[config.rowField] ?? '').trim() || '(Blank)';
    if (!rowKeySet.has(rKey)) {
      rowKeySet.add(rKey);
      rowKeys.push(rKey);
    }

    const cKey: string = config.colField
      ? ((rec[config.colField] ?? '').trim() || '(Blank)')
      : '__VALUE__';
    if (config.colField && !colKeySet.has(cKey)) {
      colKeySet.add(cKey);
      colKeys.push(cKey);
    }

    const rawVal: string = (rec[config.valueField] ?? '').trim();
    const numVal: number = Number(rawVal);
    const mapKey = `${rKey}\u0000${cKey}`;
    const bucket = buckets.get(mapKey) ?? { nums: [], count: 0 };
    if (rawVal !== '') bucket.count += 1;
    if (rawVal !== '' && Number.isFinite(numVal)) {
      bucket.nums.push(numVal);
    }
    buckets.set(mapKey, bucket);
  }

  const headers: string[] = config.colField
    ? [config.rowField, ...colKeys, 'Grand Total']
    : [config.rowField, `${config.agg}(${config.valueField})`];

  const rows: string[][] = [];
  for (const rKey of rowKeys) {
    if (!config.colField) {
      const b = buckets.get(`${rKey}\u0000__VALUE__`) ?? { nums: [], count: 0 };
      rows.push([rKey, aggregateValues(b.nums, b.count, config.agg)]);
    } else {
      const rowAllNums: number[] = [];
      let rowAllCount = 0;
      const vals: string[] = colKeys.map((cKey: string): string => {
        const b = buckets.get(`${rKey}\u0000${cKey}`) ?? { nums: [], count: 0 };
        rowAllNums.push(...b.nums);
        rowAllCount += b.count;
        return aggregateValues(b.nums, b.count, config.agg);
      });
      rows.push([rKey, ...vals, aggregateValues(rowAllNums, rowAllCount, config.agg)]);
    }
  }

  const cells: Record<string, { readonly raw: string }> = {};
  headers.forEach((h: string, cIdx: number): void => {
    cells[`${colIndexToLabel(cIdx)}1`] = { raw: h };
  });
  rows.forEach((row: string[], rIdx: number): void => {
    row.forEach((val: string, cIdx: number): void => {
      cells[`${colIndexToLabel(cIdx)}${rIdx + 2}`] = { raw: val };
    });
  });

  return { headers, rows, cells };
}
