import { describe, expect, it } from 'vitest';
import { mapWithConcurrency } from '../src/shared/asyncPool';
import { createAppError, err, ok } from '../src/shared/result';

describe('mapWithConcurrency', () => {
  it('runs bounded concurrent workers, preserves output order, and reports progress', async () => {
    const items: ReadonlyArray<number> = [1, 2, 3, 4, 5, 6];
    let active: number = 0;
    let maxActive: number = 0;
    const progressCalls: number[] = [];

    const res = await mapWithConcurrency(
      items,
      3,
      async (n: number) => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((r) => setTimeout(r, (7 - n) * 4));
        active -= 1;
        return ok(n * 10);
      },
      (done: number) => {
        progressCalls.push(done);
      },
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value).toEqual([10, 20, 30, 40, 50, 60]);
    expect(maxActive).toBeLessThanOrEqual(3);
    expect(maxActive).toBeGreaterThan(1);
    expect(progressCalls).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('returns the first error cleanly', async () => {
    const res = await mapWithConcurrency([1, 2, 3], 2, async (n: number) =>
      n === 2 ? err(createAppError('CONVERSION_FAILED', 'bad item')) : ok(n),
    );
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.message).toBe('bad item');
  });
});
