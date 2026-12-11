import { addScaled, normalize } from "@/core/cluster/vectors";
import type { EmbedTexts } from "./text";

/** Turns texts into unit-length vectors, one per text, in order. */
export type Embedder = {
  readonly model: string;
  embed(texts: string[]): Promise<Float32Array[]>;
};

/** Share of the combined vector that comes from the system prompt and tools. */
export const CONTEXT_WEIGHT = 0.8;

export const DEFAULT_EMBED_BATCH = 64;

/**
 * Embeds each distinct text once. Texts are sorted by length (then by text) before
 * batching, so batches need less padding and are formed the same way for the same
 * input. That matters because quantised models give slightly different vectors for
 * the same text in a different batch.
 */
export async function embedUnique(
  texts: Iterable<string>,
  embedder: Embedder,
  opts: { batchSize?: number; onBatch?: (done: number, total: number) => void } = {},
): Promise<Map<string, Float32Array>> {
  const unique = [...new Set(texts)].sort(
    (a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0),
  );
  const batchSize = opts.batchSize ?? DEFAULT_EMBED_BATCH;
  const out = new Map<string, Float32Array>();
  for (let i = 0; i < unique.length; i += batchSize) {
    const batch = unique.slice(i, i + batchSize);
    const vectors = await embedder.embed(batch);
    if (vectors.length !== batch.length) {
      throw new Error(`Embedder returned ${vectors.length} vectors for ${batch.length} texts`);
    }
    batch.forEach((text, j) => out.set(text, vectors[j] as Float32Array));
    opts.onBatch?.(Math.min(i + batchSize, unique.length), unique.length);
  }
  return out;
}

/** Weighted sum of the context and query vectors, renormalised. */
export function combineVectors(
  context: Float32Array | null,
  query: Float32Array,
  contextWeight = CONTEXT_WEIGHT,
): Float32Array {
  if (!context) return normalize(Float32Array.from(query));
  const out = new Float32Array(query.length);
  addScaled(out, context, contextWeight);
  addScaled(out, query, 1 - contextWeight);
  return normalize(out);
}

/** All texts that need embedding for these records. */
export function textsToEmbed(records: readonly EmbedTexts[]): string[] {
  const texts: string[] = [];
  for (const r of records) {
    if (r.context) texts.push(r.context);
    texts.push(r.query);
  }
  return texts;
}
