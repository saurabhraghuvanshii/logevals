import { createRng } from "@/core/random";
import { dot, normalize, type Vector } from "./vectors";

export type Projection2d = {
  mean: Float32Array;
  axes: [Float32Array, Float32Array];
  /** [x, y] per input point. */
  coords: [number, number][];
};

const ITERATIONS = 100;

/** Top principal component of centred data by power iteration, orthogonal to `exclude`. */
function topComponent(
  points: readonly Vector[],
  mean: Float32Array,
  exclude: Float32Array | null,
  seed: number,
): Float32Array {
  const dims = mean.length;
  const rng = createRng(seed);
  let v = normalize(Float32Array.from({ length: dims }, () => rng() - 0.5));
  const centred = new Float32Array(dims);
  for (let iter = 0; iter < ITERATIONS; iter++) {
    const next = new Float32Array(dims);
    for (const p of points) {
      for (let d = 0; d < dims; d++) centred[d] = (p[d] as number) - (mean[d] as number);
      const s = dot(centred, v);
      for (let d = 0; d < dims; d++) next[d] = (next[d] as number) + s * (centred[d] as number);
    }
    if (exclude) {
      const s = dot(next, exclude);
      for (let d = 0; d < dims; d++) next[d] = (next[d] as number) - s * (exclude[d] as number);
    }
    if (dot(next, next) === 0) break;
    const converged = Math.abs(dot(normalize(next), v)) > 1 - 1e-9;
    v = next;
    if (converged) break;
  }
  // Fix the sign so the axis does not flip between runs.
  let largest = 0;
  for (let d = 1; d < dims; d++)
    if (Math.abs(v[d] as number) > Math.abs(v[largest] as number)) largest = d;
  if ((v[largest] as number) < 0) for (let d = 0; d < dims; d++) v[d] = -(v[d] as number);
  return v;
}

/** 2D PCA for the scatter plot. Deterministic for the same input. */
export function pca2d(points: readonly Vector[], seed = 7): Projection2d {
  const dims = (points[0] as Vector | undefined)?.length ?? 0;
  const mean = new Float32Array(dims);
  for (const p of points)
    for (let d = 0; d < dims; d++) mean[d] = (mean[d] as number) + (p[d] as number);
  if (points.length > 0)
    for (let d = 0; d < dims; d++) mean[d] = (mean[d] as number) / points.length;
  const first = topComponent(points, mean, null, seed);
  const second = topComponent(points, mean, first, seed + 1);
  const axes: [Float32Array, Float32Array] = [first, second];
  return { mean, axes, coords: points.map((p) => projectPoint({ mean, axes }, p)) };
}

/** Projects any vector (for example a centroid) onto the same axes. */
export function projectPoint(
  projection: Pick<Projection2d, "mean" | "axes">,
  p: Vector,
): [number, number] {
  const [a, b] = projection.axes;
  let x = 0;
  let y = 0;
  for (let d = 0; d < projection.mean.length; d++) {
    const c = (p[d] as number) - (projection.mean[d] as number);
    x += c * (a[d] as number);
    y += c * (b[d] as number);
  }
  return [x, y];
}
