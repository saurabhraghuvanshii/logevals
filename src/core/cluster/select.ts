import { createRng, shuffle } from "@/core/random";
import { taskKinds, type TaskKind } from "@/core/ingest/types";
import { DEFAULT_SEED, runKmeans } from "./kmeans";
import { distanceMatrix, SILHOUETTE_SAMPLE, silhouetteScore } from "./silhouette";
import { meanOf, squaredDistance, type Vector } from "./vectors";

export type ClusterOptions = {
  seed?: number;
  kMin?: number;
  kMax?: number;
  /** Clusters below this share of traffic are merged into their nearest neighbour. */
  minShare?: number;
  /** k is chosen by running k-means on a sample of at most this many points. */
  selectionSample?: number;
  silhouetteSample?: number;
};

export const CLUSTER_DEFAULTS = {
  seed: DEFAULT_SEED,
  kMin: 2,
  kMax: 12,
  minShare: 0.02,
  selectionSample: 5000,
  silhouetteSample: SILHOUETTE_SAMPLE,
} as const;

export type ClusterSummary = {
  /** 0-based, ordered by size, largest first. */
  index: number;
  size: number;
  trafficShare: number;
  centroid: Float32Array;
};

export type ClusteringResult = {
  /** Cluster index per input point. */
  assignments: number[];
  clusters: ClusterSummary[];
  /** k picked by silhouette, before tiny clusters were merged. */
  chosenK: number;
  silhouetteByK: Record<number, number>;
};

function sampleIndices(n: number, size: number, seed: number): number[] {
  const all = Array.from({ length: n }, (_, i) => i);
  if (n <= size) return all;
  return shuffle(createRng(seed), all)
    .slice(0, size)
    .sort((a, b) => a - b);
}

/** Runs k-means for each k in range on a sample and picks the best silhouette. */
export function chooseK(
  points: readonly Vector[],
  opts: ClusterOptions = {},
): { k: number; silhouetteByK: Record<number, number> } {
  const o = { ...CLUSTER_DEFAULTS, ...opts };
  const sample = sampleIndices(points.length, o.selectionSample, o.seed).map(
    (i) => points[i] as Vector,
  );
  const kMax = Math.min(o.kMax, sample.length - 1);
  if (kMax < o.kMin) return { k: 1, silhouetteByK: {} };

  // Silhouette is scored on a sub-sample of the k-means sample, with one shared distance matrix.
  const scored = sampleIndices(sample.length, o.silhouetteSample, o.seed + 1);
  const distances = distanceMatrix(scored.map((i) => sample[i] as Vector));

  const silhouetteByK: Record<number, number> = {};
  let best = { k: o.kMin, score: -Infinity };
  for (let k = o.kMin; k <= kMax; k++) {
    const { assignments } = runKmeans(sample, k, o.seed);
    const score = silhouetteScore(
      distances,
      scored.map((i) => assignments[i] as number),
    );
    silhouetteByK[k] = score;
    // Strictly greater, so ties keep the smaller k.
    if (score > best.score) best = { k, score };
  }
  return { k: best.k, silhouetteByK };
}

/**
 * Repeatedly merges the smallest cluster under `minShare` into the cluster with
 * the nearest centroid, then renumbers clusters by size (largest first).
 */
export function mergeSmallClusters(
  points: readonly Vector[],
  assignments: readonly number[],
  minShare: number,
): { assignments: number[]; clusters: ClusterSummary[] } {
  const n = points.length;
  const dims = (points[0] as Vector | undefined)?.length ?? 0;
  const members = new Map<number, number[]>();
  assignments.forEach((c, i) => {
    const list = members.get(c);
    if (list) list.push(i);
    else members.set(c, [i]);
  });
  const centroids = new Map([...members].map(([c, idx]) => [c, meanOf(points, idx, dims)]));

  for (;;) {
    if (members.size <= 1) break;
    const [smallest] = [...members].sort((a, b) => a[1].length - b[1].length || a[0] - b[0]);
    if (!smallest || smallest[1].length / n >= minShare) break;
    const [id, idx] = smallest;
    const from = centroids.get(id) as Float32Array;
    let target = -1;
    let targetDist = Infinity;
    for (const [other, c] of centroids) {
      if (other === id) continue;
      const d = squaredDistance(from, c);
      if (d < targetDist || (d === targetDist && other < target)) {
        target = other;
        targetDist = d;
      }
    }
    const merged = [...(members.get(target) as number[]), ...idx].sort((a, b) => a - b);
    members.set(target, merged);
    members.delete(id);
    centroids.delete(id);
    centroids.set(target, meanOf(points, merged, dims));
  }

  const ordered = [...members].sort((a, b) => b[1].length - a[1].length || a[0] - b[0]);
  const out = new Array<number>(n).fill(-1);
  const clusters = ordered.map(([id, idx], index) => {
    for (const i of idx) out[i] = index;
    return {
      index,
      size: idx.length,
      trafficShare: idx.length / n,
      centroid: centroids.get(id) as Float32Array,
    };
  });
  return { assignments: out, clusters };
}

/** Choose k, fit k-means on every point, merge tiny clusters. */
export function clusterPoints(
  points: readonly Vector[],
  opts: ClusterOptions = {},
): ClusteringResult {
  if (points.length === 0) throw new Error("No points to cluster");
  const o = { ...CLUSTER_DEFAULTS, ...opts };
  const { k, silhouetteByK } = chooseK(points, o);
  const assignments =
    k === 1 ? new Array<number>(points.length).fill(0) : runKmeans(points, k, o.seed).assignments;
  const merged = mergeSmallClusters(points, assignments, o.minShare);
  return { ...merged, chosenK: k, silhouetteByK };
}

export function countTaskKinds(kinds: Iterable<TaskKind>): Map<TaskKind, number> {
  const counts = new Map<TaskKind, number>();
  for (const k of kinds) counts.set(k, (counts.get(k) ?? 0) + 1);
  return counts;
}

/** Most common task kind; ties go to the earlier kind in `taskKinds`. */
export function majorityTaskKind(counts: ReadonlyMap<TaskKind, number>): TaskKind {
  let best: TaskKind = "other";
  let bestCount = 0;
  for (const kind of taskKinds) {
    const c = counts.get(kind) ?? 0;
    if (c > bestCount) {
      best = kind;
      bestCount = c;
    }
  }
  return best;
}

/** Indices of the `count` points nearest a centroid, nearest first. */
export function nearestToCentroid(
  points: readonly Vector[],
  members: readonly number[],
  centroid: Vector,
  count: number,
): number[] {
  return members
    .map((i) => ({ i, d: squaredDistance(points[i] as Vector, centroid) }))
    .sort((a, b) => a.d - b.d || a.i - b.i)
    .slice(0, count)
    .map((x) => x.i);
}
