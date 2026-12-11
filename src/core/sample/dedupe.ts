import { dot, type Vector } from "@/core/cluster/vectors";

/**
 * `vector` is the clustering vector. Records in one cluster usually share a system
 * prompt, which dominates that vector, so `queryVector` (the last user message
 * alone) is also compared when both records have one.
 */
export type Dedupable = { vector: Vector; queryVector?: Vector | null };

/** Cosine similarity; 0 when either vector is zero. */
export function cosine(a: Vector, b: Vector): number {
  const denom = Math.sqrt(dot(a, a) * dot(b, b));
  return denom === 0 ? 0 : dot(a, b) / denom;
}

/** Near duplicates: cosine above `threshold` on both the clustering and the query vectors. */
export function areNearDuplicates(a: Dedupable, b: Dedupable, threshold: number): boolean {
  if (cosine(a.vector, b.vector) <= threshold) return false;
  if (a.queryVector && b.queryVector) return cosine(a.queryVector, b.queryVector) > threshold;
  return true;
}

export function isNearDuplicate(
  item: Dedupable,
  chosen: readonly Dedupable[],
  threshold: number,
): boolean {
  return chosen.some((c) => areNearDuplicates(item, c, threshold));
}

/** Keeps the first of each group of near duplicates, in input order. */
export function dedupeNear<T extends Dedupable>(items: readonly T[], threshold: number): T[] {
  const kept: T[] = [];
  for (const item of items) if (!isNearDuplicate(item, kept, threshold)) kept.push(item);
  return kept;
}
