import type { Vector } from "@/core/cluster/vectors";
import { diversePicker, hardPicker, Selection, typicalPicker, type Picker } from "./samplers";
import { SAMPLE_DEFAULTS, STRATA, type Candidate, type Pick, type Stratum } from "./types";

export type SampleOptions = {
  seed: number;
  maxCases?: number;
  minCases?: number;
  duplicateCosine?: number;
  diversePool?: number;
};

export type ClusterSample = {
  /** In pick order: kept (pinned) cases first. */
  picks: Pick[];
  tooSmall: boolean;
};

/** Case counts per stratum for `n` cases: 60% typical, 30% diverse, the rest hard. */
export function stratumQuotas(n: number): Record<Stratum, number> {
  const typical = Math.round(n * SAMPLE_DEFAULTS.shares.typical);
  const diverse = Math.round(n * SAMPLE_DEFAULTS.shares.diverse);
  return { typical, diverse, hard: Math.max(n - typical - diverse, 0) };
}

/**
 * Samples one cluster. `kept` are cases that survive re-sampling (pinned); they
 * count toward their stratum's quota. Candidates must not include excluded records.
 *
 * Strata take turns in proportion to their quotas, so when near duplicates leave
 * fewer distinct records than wanted, every stratum still gets its share.
 */
export function sampleCluster(
  candidates: readonly Candidate[],
  centroid: Vector,
  kept: readonly Pick[],
  options: SampleOptions,
): ClusterSample {
  const maxCases = options.maxCases ?? SAMPLE_DEFAULTS.maxCases;
  const minCases = options.minCases ?? SAMPLE_DEFAULTS.minCases;
  const selection = new Selection(options.duplicateCosine ?? SAMPLE_DEFAULTS.duplicateCosine);
  const byIndex = new Map(candidates.map((c) => [c.index, c]));

  const picks: Pick[] = [];
  const have: Record<Stratum, number> = { typical: 0, diverse: 0, hard: 0 };
  for (const k of kept) {
    const c = byIndex.get(k.index);
    if (!c || selection.chosen.has(c.index)) continue;
    selection.take(c);
    picks.push(k);
    have[k.stratum]++;
  }

  const n = Math.max(Math.min(maxCases, candidates.length), picks.length);
  const quota = stratumQuotas(n);
  const pickers: Record<Stratum, Picker> = {
    typical: typicalPicker(candidates, centroid, selection),
    hard: hardPicker(candidates, selection),
    diverse: diversePicker(candidates, selection, {
      seed: options.seed,
      pool: options.diversePool ?? SAMPLE_DEFAULTS.diversePool,
    }),
  };
  const exhausted = new Set<Stratum>();
  while (picks.length < n) {
    // The stratum furthest behind its proportional share goes next.
    const progress = (picks.length + 1) / n;
    let next: Stratum | null = null;
    let nextGap = -Infinity;
    for (const s of STRATA) {
      if (exhausted.has(s)) continue;
      const gap = quota[s] * progress - have[s];
      if (gap > nextGap) {
        next = s;
        nextGap = gap;
      }
    }
    if (!next) break;
    const c = pickers[next]();
    if (!c) {
      exhausted.add(next);
      continue;
    }
    picks.push({ index: c.index, stratum: next });
    have[next]++;
  }
  return { picks, tooSmall: picks.length < minCases };
}
