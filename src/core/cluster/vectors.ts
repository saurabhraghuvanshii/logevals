/** Small dense-vector helpers. Vectors are Float32Array or number[]. */
export type Vector = ArrayLike<number>;

export function dot(a: Vector, b: Vector): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i] as number) * (b[i] as number);
  return s;
}

export function squaredDistance(a: Vector, b: Vector): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) {
    const d = (a[i] as number) - (b[i] as number);
    s += d * d;
  }
  return s;
}

/** out += v * scale, in place. */
export function addScaled(out: Float32Array | number[], v: Vector, scale: number): void {
  for (let i = 0; i < out.length; i++) out[i] = (out[i] as number) + (v[i] as number) * scale;
}

/** Scales to unit length in place. A zero vector is left as is. */
export function normalize<T extends Float32Array | number[]>(v: T): T {
  const norm = Math.sqrt(dot(v, v));
  if (norm > 0) for (let i = 0; i < v.length; i++) v[i] = (v[i] as number) / norm;
  return v;
}

/** Mean of the vectors at the given indices. */
export function meanOf(
  points: readonly Vector[],
  indices: readonly number[],
  dims: number,
): Float32Array {
  const out = new Float32Array(dims);
  if (indices.length === 0) return out;
  for (const i of indices) addScaled(out, points[i] as Vector, 1);
  for (let d = 0; d < dims; d++) out[d] = (out[d] as number) / indices.length;
  return out;
}

export function nearestIndex(point: Vector, centroids: readonly Vector[]): number {
  let best = -1;
  let bestDist = Infinity;
  centroids.forEach((c, i) => {
    const d = squaredDistance(point, c);
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  });
  return best;
}
