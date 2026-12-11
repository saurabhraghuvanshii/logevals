/** Volume projection, savings with a range, and latency statistics. */
import { createRng, hashString } from "../random";
import { percentile } from "../replay/summary";

export const DAYS_PER_MONTH = 30;
const DAY_MS = 86_400_000;

export type VolumeProjection =
  | {
      source: "log_window";
      windowDays: number;
      /** Requests per month per cluster ID (unclustered records under "unclustered"). */
      perCluster: Map<string, number>;
      total: number;
    }
  | { source: "user"; perCluster: Map<string, number>; total: number }
  | { source: "unavailable"; reason: string };

/**
 * Requests per month: the log window's records scaled to 30 days. Without at
 * least two distinct timestamps, uses `monthlyVolume` (split by record share)
 * when given, else returns "unavailable" so the caller can ask for it.
 */
export function projectVolume(
  records: readonly { clusterId: string | null; ts: Date | null }[],
  opts: { monthlyVolume?: number } = {},
): VolumeProjection {
  const counts = new Map<string, number>();
  for (const r of records) {
    const key = r.clusterId ?? "unclustered";
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const times = records.flatMap((r) => (r.ts ? [r.ts.getTime()] : []));
  const span = times.length >= 2 ? Math.max(...times) - Math.min(...times) : 0;
  if (opts.monthlyVolume !== undefined) {
    const n = records.length || 1;
    const perCluster = new Map(
      [...counts].map(([k, c]) => [k, (opts.monthlyVolume ?? 0) * (c / n)]),
    );
    return { source: "user", perCluster, total: opts.monthlyVolume };
  }
  if (span <= 0) {
    return {
      source: "unavailable",
      reason:
        "The logs have no usable timestamps. Give a monthly request volume to project savings.",
    };
  }
  const factor = (DAYS_PER_MONTH * DAY_MS) / span;
  const perCluster = new Map([...counts].map(([k, c]) => [k, c * factor]));
  return {
    source: "log_window",
    windowDays: span / DAY_MS,
    perCluster,
    total: records.length * factor,
  };
}

export type Range = { mid: number; low: number; high: number };

/**
 * Saving per request from paired costs (the same case on both models): the mean
 * difference, with a seeded 90% bootstrap range over the cases. Null with no pairs.
 */
export function pairedSaving(
  pairs: readonly { incumbent: number; candidate: number }[],
  opts: { seed?: string; resamples?: number; level?: number } = {},
): Range | null {
  const n = pairs.length;
  if (n === 0) return null;
  const diffs = pairs.map((p) => p.incumbent - p.candidate);
  const mean = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const resamples = opts.resamples ?? 1000;
  const level = opts.level ?? 0.9;
  const rng = createRng(hashString(opts.seed ?? "savings"));
  const means: number[] = [];
  for (let r = 0; r < resamples; r++) {
    let total = 0;
    for (let i = 0; i < n; i++) total += diffs[Math.floor(rng() * n)] ?? 0;
    means.push(total / n);
  }
  means.sort((a, b) => a - b);
  const at = (q: number) => means[Math.min(resamples - 1, Math.floor(q * resamples))] ?? 0;
  return { mid: mean(diffs), low: at((1 - level) / 2), high: at(1 - (1 - level) / 2) };
}

export const scaleRange = (r: Range, by: number): Range => ({
  mid: r.mid * by,
  low: r.low * by,
  high: r.high * by,
});

export function addRanges(ranges: readonly Range[]): Range {
  return ranges.reduce(
    (a, r) => ({ mid: a.mid + r.mid, low: a.low + r.low, high: a.high + r.high }),
    {
      mid: 0,
      low: 0,
      high: 0,
    },
  );
}

/** Mean cost per request; null if there are no costs or any is unknown. */
export function meanCost(costs: readonly (number | null)[]): number | null {
  if (costs.length === 0 || costs.some((c) => c === null)) return null;
  return (costs as number[]).reduce((s, c) => s + c, 0) / costs.length;
}

export type LatencyStats = {
  ttftMs: { p50: number | null; p95: number | null };
  totalMs: { p50: number | null; p95: number | null };
};

export function latencyStats(
  rows: readonly { ttftMs: number | null; totalMs: number | null }[],
): LatencyStats {
  const ttft = rows.map((r) => r.ttftMs);
  const total = rows.map((r) => r.totalMs);
  return {
    ttftMs: { p50: percentile(ttft, 50), p95: percentile(ttft, 95) },
    totalMs: { p50: percentile(total, 50), p95: percentile(total, 95) },
  };
}
