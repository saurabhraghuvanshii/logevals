import type { Vector } from "./vectors";

/** Centroid of two clusters joined together: the size-weighted mean of their centroids. */
export function mergeCentroids(
  a: { centroid: Vector; size: number },
  b: { centroid: Vector; size: number },
): Float32Array {
  const total = a.size + b.size;
  if (total <= 0) throw new Error("Cannot merge two empty clusters");
  if (a.centroid.length !== b.centroid.length) throw new Error("Centroid sizes differ");
  return Float32Array.from(
    { length: a.centroid.length },
    (_, d) => ((a.centroid[d] as number) * a.size + (b.centroid[d] as number) * b.size) / total,
  );
}

/** Size-weighted mean of two optional 2D positions. */
export function mergePositions(
  a: { x: number | null; y: number | null; size: number },
  b: { x: number | null; y: number | null; size: number },
): { x: number | null; y: number | null } {
  if (a.x === null || a.y === null || b.x === null || b.y === null) return { x: null, y: null };
  const total = a.size + b.size;
  return { x: (a.x * a.size + b.x * b.size) / total, y: (a.y * a.size + b.y * b.size) / total };
}
