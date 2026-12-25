import { ok, type Result } from './result';

/**
 * Runs `worker` over `items` with a bounded concurrency limit, preserving order
 * and returning the first error encountered.
 */
export async function mapWithConcurrency<T, U>(
  items: ReadonlyArray<T>,
  concurrency: number,
  worker: (item: T, index: number) => Promise<Result<U>>,
  onProgress?: (completed: number, total: number) => void,
): Promise<Result<ReadonlyArray<U>>> {
  if (items.length === 0) {
    return ok([]);
  }
  const limit: number = Math.max(1, Math.min(concurrency, items.length));
  const results: Array<U | undefined> = new Array<U | undefined>(items.length);
  let nextIndex: number = 0;
  let completed: number = 0;
  let firstError: Result<U> | null = null;

  const runWorker = async (): Promise<void> => {
    while (firstError === null) {
      const current: number = nextIndex;
      if (current >= items.length) return;
      nextIndex += 1;

      const item: T | undefined = items[current];
      if (item === undefined) continue;
      const res: Result<U> = await worker(item, current);
      if (!res.ok) {
        firstError = res;
        return;
      }
      results[current] = res.value;
      completed += 1;
      onProgress?.(completed, items.length);
    }
  };

  await Promise.all(Array.from({ length: limit }, () => runWorker()));
  if (firstError !== null) {
    return firstError as Result<ReadonlyArray<U>>;
  }
  return ok(results as ReadonlyArray<U>);
}
