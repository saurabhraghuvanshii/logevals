import { createRng, shuffle } from "@/core/random";
import { squaredDistance, type Vector } from "@/core/cluster/vectors";
import { isNearDuplicate } from "./dedupe";
import type { Candidate } from "./types";

/**
 * Shared picking state for one cluster: what is already chosen, so every sampler
 * skips chosen records and near duplicates of them.
 */
export class Selection {
  readonly chosen = new Set<number>();
  readonly items: Candidate[] = [];
  constructor(readonly duplicateCosine: number) {}

  canTake(c: Candidate): boolean {
    return !this.chosen.has(c.index) && !isNearDuplicate(c, this.items, this.duplicateCosine);
  }

  take(c: Candidate): void {
    this.chosen.add(c.index);
    this.items.push(c);
  }
}

/** Returns the next pick (already added to the selection), or null when out of candidates. */
export type Picker = () => Candidate | null;

/** Walks candidates in a fixed order, taking those the selection allows. */
function orderedPicker(ordered: readonly Candidate[], selection: Selection): Picker {
  let i = 0;
  return () => {
    while (i < ordered.length) {
      const c = ordered[i++] as Candidate;
      if (selection.canTake(c)) {
        selection.take(c);
        return c;
      }
    }
    return null;
  };
}

/** Typical: nearest to the centroid first. */
export function typicalPicker(
  candidates: readonly Candidate[],
  centroid: Vector,
  selection: Selection,
): Picker {
  const ordered = candidates
    .map((c) => ({ c, d: squaredDistance(c.vector, centroid) }))
    .sort((a, b) => a.d - b.d || a.c.index - b.c.index)
    .map((x) => x.c);
  return orderedPicker(ordered, selection);
}

/** Higher is harder: long input, several user turns, tool calls in the answer. */
export function hardness(c: Candidate, maxPromptTokens: number): number {
  const length = maxPromptTokens > 0 ? c.promptTokens / maxPromptTokens : 0;
  const turns = Math.min(Math.max(c.userTurns - 1, 0), 4) / 4;
  return length + turns + (c.hasToolCalls ? 1 : 0);
}

/** Hard: highest `hardness` first. */
export function hardPicker(candidates: readonly Candidate[], selection: Selection): Picker {
  const maxTokens = candidates.reduce((m, c) => Math.max(m, c.promptTokens), 0);
  const ordered = candidates
    .map((c) => ({ c, h: hardness(c, maxTokens) }))
    .sort((a, b) => b.h - a.h || a.c.index - b.c.index)
    .map((x) => x.c);
  return orderedPicker(ordered, selection);
}

/**
 * Diverse: farthest-point sampling. Each pick is the member farthest from
 * everything chosen so far, by any sampler. Large clusters are first cut to a
 * seeded random pool so the cost stays bounded.
 */
export function diversePicker(
  candidates: readonly Candidate[],
  selection: Selection,
  opts: { seed: number; pool: number },
): Picker {
  const pool =
    candidates.length > opts.pool
      ? shuffle(createRng(opts.seed), candidates).slice(0, opts.pool)
      : [...candidates];
  pool.sort((a, b) => a.index - b.index);
  // Distance to the nearest chosen item; -1 marks members already chosen or rejected.
  const minDist = pool.map(() => Infinity);
  let seen = 0;
  return () => {
    for (; seen < selection.items.length; seen++) {
      const chosen = selection.items[seen] as Candidate;
      pool.forEach((c, i) => {
        if ((minDist[i] as number) < 0) return;
        minDist[i] =
          c.index === chosen.index
            ? -1
            : Math.min(minDist[i] as number, squaredDistance(c.vector, chosen.vector));
      });
    }
    for (;;) {
      let best = -1;
      for (let i = 0; i < pool.length; i++) {
        // With nothing chosen yet every distance is Infinity; the lowest index wins.
        const d = minDist[i] as number;
        if (d >= 0 && (best === -1 || d > (minDist[best] as number))) best = i;
      }
      if (best === -1) return null;
      const pick = pool[best] as Candidate;
      minDist[best] = -1;
      if (selection.canTake(pick)) {
        selection.take(pick);
        return pick;
      }
    }
  };
}

/** Up to `count` picks from a picker. */
export function drain(picker: Picker, count: number): Candidate[] {
  const out: Candidate[] = [];
  while (out.length < count) {
    const c = picker();
    if (!c) break;
    out.push(c);
  }
  return out;
}
