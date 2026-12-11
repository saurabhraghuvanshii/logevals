/**
 * Per-cluster decision: the cheapest candidate that clears the quality bar,
 * or "keep the incumbent" with the closest candidate and why it failed.
 */
import type { GroupStats } from "../score/stats";

export const RECOMMEND_DEFAULTS = {
  /** Strict mode: the interval's lower bound must clear `bar - strictMargin`. */
  strict: true,
  strictMargin: 0.05,
  /** Share of cases allowed to fail a hard check. */
  maxHardCheckFailRate: 0.02,
};

export type PickOptions = {
  bar: number;
  strict?: boolean;
  strictMargin?: number;
  maxHardCheckFailRate?: number;
};

export type CandidateInput = {
  modelId: string;
  quality: GroupStats | null;
  /** Mean cost per request in this cluster; null when the price is unknown. */
  costPerRequest: number | null;
  p95TotalMs: number | null;
};

export type CandidateEval = {
  modelId: string;
  rate: number | null;
  interval: [number, number] | null;
  scored: number;
  hardCheckFailRate: number | null;
  costPerRequest: number | null;
  p95TotalMs: number | null;
  /** Clears every quality rule (price aside). */
  qualityPasses: boolean;
  passes: boolean;
  /** Why it was not picked; empty for a pass. */
  reasons: string[];
};

export type ClusterDecision = {
  decision: "switch" | "keep";
  chosen: CandidateEval | null;
  /** When keeping: the candidate that came closest, to say what would need to change. */
  closest: CandidateEval | null;
  candidates: CandidateEval[];
};

const pct = (x: number) => `${Math.round(x * 1000) / 10}%`;

export function evaluateCandidate(
  c: CandidateInput,
  incumbentCost: number | null,
  opts: PickOptions,
): CandidateEval {
  const strict = opts.strict ?? RECOMMEND_DEFAULTS.strict;
  const margin = opts.strictMargin ?? RECOMMEND_DEFAULTS.strictMargin;
  const maxFail = opts.maxHardCheckFailRate ?? RECOMMEND_DEFAULTS.maxHardCheckFailRate;
  const q = c.quality;
  const reasons: string[] = [];
  const failRate = q && q.scored > 0 ? q.hardCheckFailed / q.scored : null;
  if (!q || q.scored === 0) {
    reasons.push("not scored");
  } else {
    if (q.insufficientData) reasons.push(`insufficient data (${q.scored} scored cases)`);
    if (q.rate !== null && q.rate < opts.bar) {
      reasons.push(`quality ${pct(q.rate)} is below the bar of ${pct(opts.bar)}`);
    }
    if (strict && q.interval && q.interval[0] < opts.bar - margin) {
      reasons.push(
        `the interval's lower bound ${pct(q.interval[0])} is below ${pct(opts.bar - margin)} (strict mode)`,
      );
    }
    if (failRate !== null && failRate >= maxFail) {
      reasons.push(`hard checks failed on ${pct(failRate)} of cases (limit ${pct(maxFail)})`);
    }
  }
  const qualityPasses = reasons.length === 0;
  if (c.costPerRequest === null) reasons.push("price unknown");
  else if (incumbentCost !== null && c.costPerRequest >= incumbentCost) {
    reasons.push("not cheaper than the incumbent");
  }
  return {
    modelId: c.modelId,
    rate: q?.rate ?? null,
    interval: q?.interval ?? null,
    scored: q?.scored ?? 0,
    hardCheckFailRate: failRate,
    costPerRequest: c.costPerRequest,
    p95TotalMs: c.p95TotalMs,
    qualityPasses,
    passes: reasons.length === 0,
    reasons,
  };
}

const byCostThenLatency = (a: CandidateEval, b: CandidateEval) =>
  (a.costPerRequest ?? Infinity) - (b.costPerRequest ?? Infinity) ||
  (a.p95TotalMs ?? Infinity) - (b.p95TotalMs ?? Infinity) ||
  a.modelId.localeCompare(b.modelId);

/** Cheapest passing candidate (tie-break: p95 latency), else keep the incumbent. */
export function pickPerCluster(
  candidates: readonly CandidateInput[],
  incumbentCost: number | null,
  opts: PickOptions,
): ClusterDecision {
  const evals = candidates.map((c) => evaluateCandidate(c, incumbentCost, opts));
  const passing = evals.filter((e) => e.passes).sort(byCostThenLatency);
  const chosen = passing[0] ?? null;
  if (chosen) return { decision: "switch", chosen, closest: null, candidates: evals };
  // Closest: highest quality, then fewest problems, then cheapest.
  const closest =
    [...evals].sort(
      (a, b) =>
        (b.rate ?? -1) - (a.rate ?? -1) ||
        a.reasons.length - b.reasons.length ||
        byCostThenLatency(a, b),
    )[0] ?? null;
  return { decision: "keep", chosen: null, closest, candidates: evals };
}
