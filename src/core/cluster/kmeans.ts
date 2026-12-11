import { kmeans } from "ml-kmeans";
import type { Vector } from "./vectors";

export type KmeansResult = {
  /** Cluster index per point, in input order. */
  assignments: number[];
  centroids: Float32Array[];
  converged: boolean;
};

export const DEFAULT_SEED = 42;

/** k-means++ with a fixed seed: same points in the same order give the same result. */
export function runKmeans(points: readonly Vector[], k: number, seed = DEFAULT_SEED): KmeansResult {
  if (!Number.isInteger(k) || k < 1) throw new Error(`k must be a positive integer, got ${k}`);
  if (points.length < k) throw new Error(`Cannot make ${k} clusters from ${points.length} points`);
  const data = points.map((p) => Array.from(p));
  const result = kmeans(data, k, { seed, initialization: "kmeans++", maxIterations: 100 });
  return {
    assignments: result.clusters,
    centroids: result.centroids.map((c) => Float32Array.from(c)),
    converged: result.converged,
  };
}
