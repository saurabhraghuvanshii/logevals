import { describe, expect, it } from "vitest";
import { createRng } from "@/core/random";
import { normalize } from "@/core/cluster/vectors";
import { areNearDuplicates, cosine, dedupeNear, isNearDuplicate } from "./dedupe";
import { sampleCluster, stratumQuotas } from "./plan";
import { diversePicker, drain, hardness, hardPicker, Selection, typicalPicker } from "./samplers";
import type { Candidate } from "./types";

const cand = (index: number, vector: number[], extra: Partial<Candidate> = {}): Candidate => ({
  index,
  vector,
  promptTokens: 100,
  userTurns: 1,
  hasToolCalls: false,
  ...extra,
});

/** `n` random unit vectors in 16 dims with varied hardness features. */
function randomCandidates(n: number, seed = 1): Candidate[] {
  const rng = createRng(seed);
  return Array.from({ length: n }, (_, i) =>
    cand(i + 1, Array.from(normalize(Float32Array.from({ length: 16 }, () => rng() - 0.5))), {
      promptTokens: 50 + Math.floor(rng() * 1000),
      userTurns: 1 + Math.floor(rng() * 4),
      hasToolCalls: rng() < 0.2,
    }),
  );
}

describe("near-duplicate removal", () => {
  it("uses cosine similarity above the threshold", () => {
    expect(cosine([1, 0], [1, 0])).toBeCloseTo(1);
    expect(cosine([0, 0], [1, 0])).toBe(0);
    expect(isNearDuplicate({ vector: [1, 0.1] }, [{ vector: [1, 0] }], 0.98)).toBe(true);
    expect(isNearDuplicate({ vector: [1, 0.3] }, [{ vector: [1, 0] }], 0.98)).toBe(false);
  });

  it("needs the user messages to match too when both have a query vector", () => {
    // Same system prompt (clustering vectors equal) but different questions.
    const a = { vector: [1, 0], queryVector: [1, 0] };
    expect(areNearDuplicates(a, { vector: [1, 0], queryVector: [0, 1] }, 0.98)).toBe(false);
    expect(areNearDuplicates(a, { vector: [1, 0], queryVector: [1, 0.05] }, 0.98)).toBe(true);
    expect(areNearDuplicates(a, { vector: [0, 1], queryVector: [1, 0] }, 0.98)).toBe(false);
  });

  it("keeps the first of each near-duplicate group", () => {
    const items = [
      { id: "a", vector: [1, 0] },
      { id: "b", vector: [1, 0.05] },
      { id: "c", vector: [0, 1] },
      { id: "d", vector: [0.02, 1] },
    ];
    expect(dedupeNear(items, 0.98).map((x) => x.id)).toEqual(["a", "c"]);
  });
});

describe("samplers", () => {
  it("typical takes the members nearest the centroid, skipping near duplicates", () => {
    const cs = [cand(1, [0, 1]), cand(2, [1, 0]), cand(3, [1, 0.01]), cand(4, [0.7, 0.7])];
    const picked = drain(typicalPicker(cs, [1, 0], new Selection(0.98)), 2);
    expect(picked.map((c) => c.index)).toEqual([2, 4]);
  });

  it("hard prefers tool calls, multi-turn and long inputs", () => {
    const cs = [
      cand(1, [1, 0], { promptTokens: 100 }),
      cand(2, [0, 1], { promptTokens: 1000 }),
      cand(3, [-1, 0], { hasToolCalls: true }),
      cand(4, [0, -1], { userTurns: 5 }),
    ];
    expect(hardness(cs[3] as Candidate, 1000)).toBeCloseTo(1.1);
    expect(drain(hardPicker(cs, new Selection(0.98)), 3).map((c) => c.index)).toEqual([3, 4, 2]);
  });

  it("diverse spreads picks away from what is already chosen", () => {
    const cs = [cand(1, [1, 0]), cand(2, [0.9, 0.1]), cand(3, [-1, 0]), cand(4, [0, 1])];
    const sel = new Selection(0.98);
    sel.take(cs[0] as Candidate);
    const picked = drain(diversePicker(cs, sel, { seed: 1, pool: 10 }), 2);
    expect(picked.map((c) => c.index)).toEqual([3, 4]);
  });

  it("diverse uses a seeded pool for large clusters", () => {
    const cs = randomCandidates(300);
    const run = (seed: number) =>
      drain(diversePicker(cs, new Selection(0.98), { seed, pool: 50 }), 5).map((c) => c.index);
    expect(run(7)).toEqual(run(7));
    expect(run(7)).not.toEqual(run(8));
  });
});

describe("sampleCluster", () => {
  it("splits 60 cases 36 typical, 18 diverse, 6 hard", () => {
    expect(stratumQuotas(60)).toEqual({ typical: 36, diverse: 18, hard: 6 });
    expect(stratumQuotas(20)).toEqual({ typical: 12, diverse: 6, hard: 2 });
  });

  it("samples up to maxCases with every stratum, no repeats and no near duplicates", () => {
    const cs = randomCandidates(200);
    const { picks, tooSmall } = sampleCluster(cs, new Array(16).fill(0), [], { seed: 3 });
    expect(picks).toHaveLength(60);
    expect(tooSmall).toBe(false);
    const count = (s: string) => picks.filter((p) => p.stratum === s).length;
    expect([count("typical"), count("diverse"), count("hard")]).toEqual([36, 18, 6]);
    expect(new Set(picks.map((p) => p.index)).size).toBe(60);
    const vectors = picks.map((p) => cs.find((c) => c.index === p.index)?.vector ?? []);
    for (let i = 0; i < vectors.length; i++) {
      for (let j = i + 1; j < vectors.length; j++) {
        expect(cosine(vectors[i] ?? [], vectors[j] ?? [])).toBeLessThanOrEqual(0.98);
      }
    }
  });

  it("gives the same picks for the same seed", () => {
    const cs = randomCandidates(500, 4);
    const opts = { seed: 9, diversePool: 100 };
    expect(sampleCluster(cs, new Array(16).fill(0), [], opts)).toEqual(
      sampleCluster(cs, new Array(16).fill(0), [], opts),
    );
  });

  it("keeps pinned cases and counts them toward their stratum", () => {
    const cs = randomCandidates(100);
    const kept = [
      { index: 50, stratum: "hard" as const },
      { index: 51, stratum: "hard" as const },
    ];
    const { picks } = sampleCluster(cs, new Array(16).fill(0), kept, { seed: 1, maxCases: 20 });
    expect(picks.slice(0, 2)).toEqual(kept);
    expect(picks).toHaveLength(20);
    expect(picks.filter((p) => p.stratum === "hard")).toHaveLength(2);
  });

  it("flags a cluster that is too small, and near duplicates shrink it", () => {
    const same = Array.from({ length: 30 }, (_, i) => cand(i + 1, [1, 0, 0]));
    const distinct = [cand(100, [0, 1, 0]), cand(101, [0, 0, 1])];
    const { picks, tooSmall } = sampleCluster([...same, ...distinct], [1, 0, 0], [], { seed: 1 });
    expect(picks).toHaveLength(3);
    expect(tooSmall).toBe(true);
  });

  it("still covers every stratum when near duplicates cut the supply", () => {
    // 50 records but only 10 distinct questions: strata take turns, so none is starved.
    const rng = createRng(2);
    const questions = Array.from({ length: 10 }, () =>
      Array.from(normalize(Float32Array.from({ length: 16 }, () => rng() - 0.5))),
    );
    const cs = Array.from({ length: 50 }, (_, i) =>
      cand(i + 1, [1, 0], { queryVector: questions[i % 10] ?? [], promptTokens: i }),
    );
    const { picks } = sampleCluster(cs, [1, 0], [], { seed: 1, maxCases: 30 });
    expect(picks).toHaveLength(10);
    for (const s of ["typical", "diverse", "hard"]) {
      expect(picks.some((p) => p.stratum === s)).toBe(true);
    }
  });
});
