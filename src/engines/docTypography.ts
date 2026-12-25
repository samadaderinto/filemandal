import { type DocTypography } from '../shared/models';

export function resolveDocTypography(value: unknown, fontChoices: readonly string[]): DocTypography {
  const saved: Readonly<Record<string, unknown>> = typeof value === 'object' && value !== null
    ? value as Readonly<Record<string, unknown>> : {};
  const family: unknown = saved['fontFamily'];
  const size: unknown = saved['fontSizePx'];
  return {
    fontFamily: typeof family === 'string' && fontChoices.includes(family) ? family : 'sans-serif',
    fontSizePx: typeof size === 'number' && Number.isFinite(size) && size >= 11 && size <= 28 ? size : 15,
  };
}
