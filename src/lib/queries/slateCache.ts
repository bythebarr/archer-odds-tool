/**
 * A 60-second, in-memory cache for the props slate builds (NBA/NFL).
 *
 * Why: every page view rebuilt the whole slate — the props finder, the hot
 * page, the parlays page, the game page, the lobby's top-props strip and
 * value board, plus the screener/builder pool builds on the warm route —
 * and each build pulls two seasons of game logs for every player on the
 * slate. The build is the same for every viewer in the same minute, so one
 * build serves them all.
 *
 * Why in memory, not the pool system or unstable_cache: the pool pattern
 * (pre-built rows in PoolSnapshot, read through unstable_cache) is what the
 * screener and builder use, and it fits them because their rows are small.
 * A built slate runs several MB — the two seasons of logs alone are past
 * the 2 MB unstable_cache entry cap the pool code documents — so the Data
 * Cache would silently refuse to store it. The cache lives in the server
 * process instead: each warm instance collapses its own minute of views
 * into one build, which is where the duplicate builds actually happen.
 *
 * Freshness: prop prices refresh on the tick's ~55-minute cadence
 * (espn-props every 55; poll-odds-nba at fixed hours), so a 60-second
 * slate is far fresher than the feed it reads — the numbers a viewer sees
 * are the same ones a per-view build would show. Callers must not mutate
 * the returned slate: it is shared (nothing in the codebase does today).
 *
 * Failed builds are not cached: the entry is dropped on rejection, so the
 * next caller retries the build instead of serving the error.
 */
export const SLATE_TTL_MS = 60_000;
/** Slates kept at once (a sport × a date each); the oldest goes first. */
export const SLATE_CACHE_MAX_ENTRIES = 8;

type Entry = { at: number; promise: Promise<unknown> };

const entries = new Map<string, Entry>();

export async function cachedSlate<T>(key: string, build: () => Promise<T>): Promise<T> {
  const now = Date.now();
  for (const [k, e] of entries) {
    if (now - e.at > SLATE_TTL_MS) entries.delete(k);
  }
  const hit = entries.get(key);
  if (hit) return hit.promise as Promise<T>;
  const promise = build();
  entries.set(key, { at: now, promise });
  promise.catch(() => {
    if (entries.get(key)?.promise === promise) entries.delete(key);
  });
  while (entries.size > SLATE_CACHE_MAX_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined) break;
    entries.delete(oldest);
  }
  return promise;
}
