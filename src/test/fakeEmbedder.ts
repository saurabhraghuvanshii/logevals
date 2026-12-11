import { hashString } from "@/core/random";
import { normalize } from "@/core/cluster/vectors";
import type { Embedder } from "@/core/embed/embedder";

/**
 * Deterministic bag-of-words embedder for tests: each word is hashed into one of
 * `dims` buckets. Texts that share words get similar vectors. No model, no network.
 */
export function fakeEmbedder(dims = 64): Embedder & { calls: string[][] } {
  const calls: string[][] = [];
  return {
    model: "test/bag-of-words",
    calls,
    async embed(texts) {
      calls.push(texts);
      return texts.map((text) => {
        const v = new Float32Array(dims);
        for (const word of text.toLowerCase().match(/[a-z]+/g) ?? []) {
          const bucket = hashString(word) % dims;
          v[bucket] = (v[bucket] as number) + 1;
        }
        return normalize(v);
      });
    },
  };
}
