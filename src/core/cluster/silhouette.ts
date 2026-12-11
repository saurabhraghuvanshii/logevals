import { squaredDistance, type Vector } from "./vectors";

/** Up to this many points are scored; silhouette is O(n^2). */
export const SILHOUETTE_SAMPLE = 2000;

/** Pairwise Euclidean distances, row-major n x n. Compute once and reuse for every k. */
export function distanceMatrix(points: readonly Vector[]): Float64Array {
  const n = points.length;
  const out = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const d = Math.sqrt(squaredDistance(points[i] as Vector, points[j] as Vector));
      out[i * n + j] = d;
      out[j * n + i] = d;
    }
  }
  return out;
}

/**
 * Mean silhouette coefficient in [-1, 1]; higher means tighter, better separated
 * clusters. Points alone in their cluster score 0. Returns 0 for fewer than 2 clusters.
 */
export function silhouetteScore(distances: Float64Array, labels: readonly number[]): number {
  const n = labels.length;
  if (distances.length !== n * n) throw new Error("Distance matrix does not match labels");
  const k = labels.reduce((max, l) => Math.max(max, l), -1) + 1;
  if (new Set(labels).size < 2) return 0;
  const sizes = new Array<number>(k).fill(0);
  for (const l of labels) sizes[l] = (sizes[l] as number) + 1;

  let total = 0;
  const sums = new Float64Array(k);
  for (let i = 0; i < n; i++) {
    sums.fill(0);
    for (let j = 0; j < n; j++) {
      if (i !== j) {
        const l = labels[j] as number;
        sums[l] = (sums[l] as number) + (distances[i * n + j] as number);
      }
    }
    const own = labels[i] as number;
    const ownSize = sizes[own] as number;
    if (ownSize <= 1) continue;
    const a = (sums[own] as number) / (ownSize - 1);
    let b = Infinity;
    for (let c = 0; c < k; c++) {
      const size = sizes[c] as number;
      if (c !== own && size > 0) b = Math.min(b, (sums[c] as number) / size);
    }
    const denom = Math.max(a, b);
    total += denom > 0 ? (b - a) / denom : 0;
  }
  return total / n;
}
