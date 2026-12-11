/**
 * Workload capacity profile from log timestamps and token counts: average and
 * peak load in 1-minute buckets, when peaks happen, and whether a gateway key's
 * limits would be hit at peak.
 */

export type LoadPoint = { ts: Date | null; promptTokens: number; completionTokens: number };

export type CapacityProfile =
  | { available: false; reason: string }
  | {
      available: true;
      requests: number;
      windowMinutes: number;
      avgRpm: number;
      peakRpm: number;
      avgTpm: number;
      peakTpm: number;
      /** Peak RPM over average RPM. */
      peakToAverage: number;
      /** Start of the busiest minute. */
      peakMinute: string;
      /** UTC hour (0-23) and weekday (0 = Sunday) with the most requests. */
      busiestHourUtc: number;
      busiestWeekdayUtc: number;
    };

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const weekdayName = (d: number) => WEEKDAYS[d] ?? String(d);

function argmax(counts: readonly number[]): number {
  let best = 0;
  for (let i = 1; i < counts.length; i++) if ((counts[i] ?? 0) > (counts[best] ?? 0)) best = i;
  return best;
}

export function capacityProfile(points: readonly LoadPoint[]): CapacityProfile {
  const timed = points.filter((p): p is LoadPoint & { ts: Date } => p.ts !== null);
  if (timed.length < 2) {
    return { available: false, reason: "not available: the logs have no usable timestamps" };
  }
  const minutes = new Map<number, { requests: number; tokens: number }>();
  const hours = new Array<number>(24).fill(0);
  const weekdays = new Array<number>(7).fill(0);
  let tokens = 0;
  for (const p of timed) {
    const minute = Math.floor(p.ts.getTime() / 60_000);
    const bucket = minutes.get(minute) ?? { requests: 0, tokens: 0 };
    const t = p.promptTokens + p.completionTokens;
    bucket.requests++;
    bucket.tokens += t;
    tokens += t;
    minutes.set(minute, bucket);
    hours[p.ts.getUTCHours()] = (hours[p.ts.getUTCHours()] ?? 0) + 1;
    weekdays[p.ts.getUTCDay()] = (weekdays[p.ts.getUTCDay()] ?? 0) + 1;
  }
  const keys = [...minutes.keys()];
  const windowMinutes = Math.max(...keys) - Math.min(...keys) + 1;
  let peakMinute = keys[0] ?? 0;
  let peakRpm = 0;
  let peakTpm = 0;
  for (const [minute, b] of minutes) {
    if (b.requests > peakRpm) {
      peakRpm = b.requests;
      peakMinute = minute;
    }
    peakTpm = Math.max(peakTpm, b.tokens);
  }
  const avgRpm = timed.length / windowMinutes;
  return {
    available: true,
    requests: timed.length,
    windowMinutes,
    avgRpm,
    peakRpm,
    avgTpm: tokens / windowMinutes,
    peakTpm,
    peakToAverage: peakRpm / avgRpm,
    peakMinute: new Date(peakMinute * 60_000).toISOString(),
    busiestHourUtc: argmax(hours),
    busiestWeekdayUtc: argmax(weekdays),
  };
}

/**
 * Requests in flight at peak: the busiest minute's rate per second times the p95
 * request time. Uses the busiest 1-minute average, not single-second bursts.
 */
export function peakConcurrency(peakRpm: number, p95TotalMs: number | null): number | null {
  if (p95TotalMs === null) return null;
  return Math.ceil((peakRpm / 60) * (p95TotalMs / 1000));
}

export type KeyLimits = {
  source: string;
  requestsPerMinute: number | null;
  tokensPerMinute: number | null;
  concurrentRequests: number | null;
};

export type LimitCheck = {
  limit: "requests per minute" | "tokens per minute" | "concurrent requests";
  needed: number | null;
  allowed: number | null;
  exceeded: boolean | null;
  sentence: string;
};

const fmt = (n: number) =>
  Number.isInteger(n) || n >= 100 ? Math.round(n).toLocaleString("en-US") : n.toFixed(1);

/** One plain sentence per limit: would peak load hit it? */
export function compareToLimits(
  need: { peakRpm: number | null; peakTpm: number | null; peakConcurrency: number | null },
  limits: KeyLimits,
): LimitCheck[] {
  const rows: [LimitCheck["limit"], number | null, number | null][] = [
    ["requests per minute", need.peakRpm, limits.requestsPerMinute],
    ["tokens per minute", need.peakTpm, limits.tokensPerMinute],
    ["concurrent requests", need.peakConcurrency, limits.concurrentRequests],
  ];
  return rows.map(([limit, needed, allowed]) => {
    if (needed === null) {
      return { limit, needed, allowed, exceeded: null, sentence: `Peak ${limit}: not available.` };
    }
    if (allowed === null) {
      return {
        limit,
        needed,
        allowed,
        exceeded: null,
        sentence: `Peak ${limit} is ${fmt(needed)}; the key's limit is unknown.`,
      };
    }
    const exceeded = needed > allowed;
    return {
      limit,
      needed,
      allowed,
      exceeded,
      sentence: exceeded
        ? `Peak ${limit} is ${fmt(needed)}, above the limit of ${fmt(allowed)}: requests would be throttled at peak. Ask for a higher limit or spread the load across keys.`
        : `Peak ${limit} is ${fmt(needed)}, within the limit of ${fmt(allowed)} (${Math.round((needed / allowed) * 100)}% used).`,
    };
  });
}
