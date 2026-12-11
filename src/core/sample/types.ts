import type { Vector } from "@/core/cluster/vectors";

export const STRATA = ["typical", "diverse", "hard"] as const;
export type Stratum = (typeof STRATA)[number];

/** One cluster member as the samplers see it. `index` is any stable caller ID. */
export type Candidate = {
  index: number;
  vector: Vector;
  /** Last user message alone; see `Dedupable`. */
  queryVector?: Vector | null;
  promptTokens: number;
  userTurns: number;
  hasToolCalls: boolean;
};

export type Pick = { index: number; stratum: Stratum };

export const SAMPLE_DEFAULTS = {
  maxCases: 60,
  /** Fewer cases than this and the cluster is "too small to judge". */
  minCases: 20,
  /** Cosine similarity above this counts as a near duplicate. */
  duplicateCosine: 0.98,
  /** Farthest-point sampling looks at a seeded sample of at most this many members. */
  diversePool: 5000,
  shares: { typical: 0.6, diverse: 0.3, hard: 0.1 },
} as const;
