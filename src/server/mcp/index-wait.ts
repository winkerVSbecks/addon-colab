/**
 * Waiting for Storybook's index to list a new collection. Storybook notices a new collection file through
 * its file watcher and re-indexes on the next index read, so a link handed out right after the
 * file is written can open before the sidebar knows the collection. `create_collection` waits here first.
 */

interface WaitForEntryOptions {
  /** Give up after this long and let the caller continue anyway. Default 3000 ms. */
  timeoutMs?: number;
  /** Time between index reads. Default 50 ms. */
  intervalMs?: number;
}

/**
 * Reads the index ids until `id` is among them. Resolves `true` once it is, `false` on timeout.
 * Never throws: a failing read counts as "not listed yet".
 */
export async function waitForIndexEntry(
  readIds: () => Promise<Iterable<string>>,
  id: string,
  { timeoutMs = 3000, intervalMs = 50 }: WaitForEntryOptions = {},
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      for (const entryId of await readIds()) if (entryId === id) return true;
    } catch {
      // The index can fail to build for a moment (a file mid-write); try again.
    }
    const left = deadline - Date.now();
    if (left <= 0) return false;
    await new Promise((resolve) => setTimeout(resolve, Math.min(intervalMs, left)));
  }
}
