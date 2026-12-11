import { createRng, hashString } from "../random";
import { STRATA, type Stratum } from "../sample/types";
import type { Verdict } from "./types";

/** Fewer scored cases than this and a (cluster, model) pair is "insufficient data". */
export const MIN_SCORED_CASES = 20;
export const BOOTSTRAP_DEFAULTS = { resamples: 1000, level: 0.95, seed: 42 };

export type ScoredCase = {
  clusterId: string;
  modelId: string;
  stratum: Stratum;
  verdict: Verdict;
  overridden: boolean;
  failedChecks: readonly string[];
};

const passes = (v: Verdict) => v === "better" || v === "equal";

/** (better + equal) / scored. Null with nothing scored. */
export function nonInferiorityRate(verdicts: readonly Verdict[]): number | null {
  if (verdicts.length === 0) return null;
  return verdicts.filter(passes).length / verdicts.length;
}

/**
 * Percentile bootstrap interval of the pass rate: resample the cases with
 * replacement, take the rate of each resample, cut the tails. Seeded, so the
 * same outcomes, in any order, give the same interval.
 */
export function bootstrapInterval(
  outcomes: readonly boolean[],
  opts: Partial<typeof BOOTSTRAP_DEFAULTS> = {},
): [number, number] | null {
  const { resamples, level, seed } = { ...BOOTSTRAP_DEFAULTS, ...opts };
  const n = outcomes.length;
  if (n === 0) return null;
  // Only the number of passes matters, so put them first: the interval then does not
  // depend on the order the cases were listed in.
  const passes = outcomes.filter(Boolean).length;
  const rng = createRng(seed);
  const rates = new Float64Array(resamples);
  for (let r = 0; r < resamples; r++) {
    let hits = 0;
    for (let i = 0; i < n; i++) if (Math.floor(rng() * n) < passes) hits++;
    rates[r] = hits / n;
  }
  rates.sort();
  const tail = (1 - level) / 2;
  const at = (q: number) =>
    rates[Math.min(resamples - 1, Math.max(0, Math.floor(q * resamples)))] ?? 0;
  return [at(tail), at(1 - tail)];
}

export type RateStats = {
  scored: number;
  better: number;
  equal: number;
  worse: number;
  rate: number | null;
};

function rateStats(verdicts: readonly Verdict[]): RateStats {
  return {
    scored: verdicts.length,
    better: verdicts.filter((v) => v === "better").length,
    equal: verdicts.filter((v) => v === "equal").length,
    worse: verdicts.filter((v) => v === "worse").length,
    rate: nonInferiorityRate(verdicts),
  };
}

export type GroupStats = RateStats & {
  clusterId: string;
  modelId: string;
  interval: [number, number] | null;
  insufficientData: boolean;
  overridden: number;
  byStratum: Record<Stratum, RateStats>;
  /** How often each hard check failed, by check name. */
  failedChecks: Record<string, number>;
  /** Cases with at least one failed hard check. */
  hardCheckFailed: number;
};

/** Rate, interval and breakdowns per (cluster, model). Groups are sorted by cluster, then model. */
export function summarizeScores(
  cases: readonly ScoredCase[],
  opts: { seed?: number; resamples?: number } = {},
): GroupStats[] {
  const groups = new Map<string, ScoredCase[]>();
  for (const c of cases) {
    const key = `${c.clusterId}\u0000${c.modelId}`;
    const list = groups.get(key);
    if (list) list.push(c);
    else groups.set(key, [c]);
  }
  return [...groups.values()]
    .map((list) => {
      const { clusterId, modelId } = list[0] as ScoredCase;
      const verdicts = list.map((c) => c.verdict);
      const failedChecks: Record<string, number> = {};
      for (const c of list) {
        for (const name of c.failedChecks) failedChecks[name] = (failedChecks[name] ?? 0) + 1;
      }
      const byStratum = Object.fromEntries(
        STRATA.map((s) => [
          s,
          rateStats(list.filter((c) => c.stratum === s).map((c) => c.verdict)),
        ]),
      ) as Record<Stratum, RateStats>;
      return {
        clusterId,
        modelId,
        ...rateStats(verdicts),
        interval: bootstrapInterval(verdicts.map(passes), {
          seed: (opts.seed ?? BOOTSTRAP_DEFAULTS.seed) ^ hashString(`${clusterId}|${modelId}`),
          ...(opts.resamples === undefined ? {} : { resamples: opts.resamples }),
        }),
        insufficientData: list.length < MIN_SCORED_CASES,
        overridden: list.filter((c) => c.overridden).length,
        byStratum,
        failedChecks,
        hardCheckFailed: list.filter((c) => c.failedChecks.length > 0).length,
      };
    })
    .sort((a, b) =>
      a.clusterId === b.clusterId
        ? a.modelId.localeCompare(b.modelId)
        : a.clusterId.localeCompare(b.clusterId),
    );
}
