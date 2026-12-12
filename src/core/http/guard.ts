/**
 * Request guards for a publicly hosted demo: a per-client rate limit and a
 * read-only switch. Pure logic; `src/proxy.ts` applies it to incoming requests.
 */

export type RateLimitDecision = { allowed: boolean; retryAfterSec: number };

export type RateLimiterOptions = {
  /** Requests allowed per client in each window. */
  limit: number;
  windowMs: number;
  /** Clock in ms, injectable for tests. */
  now?: () => number;
  /** Cap on tracked clients, so the table cannot grow without bound. */
  maxClients?: number;
};

/**
 * Fixed-window counter per client key, held in memory. Good enough for one
 * long-running process; several instances would each keep their own count.
 */
export function createRateLimiter(opts: RateLimiterOptions): (key: string) => RateLimitDecision {
  const now = opts.now ?? Date.now;
  const maxClients = opts.maxClients ?? 10_000;
  const windows = new Map<string, { start: number; count: number }>();

  return (key) => {
    const t = now();
    let w = windows.get(key);
    if (!w || t - w.start >= opts.windowMs) {
      if (!w && windows.size >= maxClients) {
        for (const [k, v] of windows) if (t - v.start >= opts.windowMs) windows.delete(k);
        // Still full of active clients: drop the oldest entry instead of growing.
        if (windows.size >= maxClients) {
          const oldest = windows.keys().next();
          if (!oldest.done) windows.delete(oldest.value);
        }
      }
      w = { start: t, count: 0 };
      windows.set(key, w);
    }
    w.count++;
    if (w.count <= opts.limit) return { allowed: true, retryAfterSec: 0 };
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((w.start + opts.windowMs - t) / 1000)),
    };
  };
}

/** The client's address behind a reverse proxy; one shared bucket when there is none. */
export function clientKey(forwardedFor: string | null): string {
  const first = forwardedFor?.split(",")[0]?.trim();
  return first ? first : "local";
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** In a read-only demo every API call that would change something is refused. */
export function isBlockedWrite(readOnly: boolean, method: string, pathname: string): boolean {
  return readOnly && pathname.startsWith("/api/") && !SAFE_METHODS.has(method.toUpperCase());
}
