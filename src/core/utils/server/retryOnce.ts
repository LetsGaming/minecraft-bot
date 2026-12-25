/** One delayed second attempt for a call that failed or answered with a value that is turned down. */

/**
 * Run `fn`; if it throws, or returns a value `accept` turns down, wait and
 * run it once more. The second attempt's outcome stands, thrown or returned.
 */
export async function retryOnce<T>(
  fn: () => Promise<T>,
  delayMs: number,
  accept: (value: T) => boolean = () => true,
): Promise<T> {
  try {
    const first = await fn();
    if (accept(first)) return first;
  } catch {
    /* retried below */
  }
  await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
  return fn();
}
