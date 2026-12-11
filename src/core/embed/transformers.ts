import type { Embedder } from "./embedder";

/**
 * Local embedder using @huggingface/transformers (ONNX on CPU). The model is
 * downloaded once into `cacheDir`. The q8 model is about 2.3x faster than fp32 on
 * CPU, but its output depends on which texts share a batch; `embedUnique` forms
 * batches deterministically, so runs stay reproducible.
 */
export async function createTransformersEmbedder(
  model: string,
  cacheDir: string,
  opts: { allowDownload?: boolean } = {},
): Promise<Embedder> {
  const { env, pipeline } = await import("@huggingface/transformers");
  env.cacheDir = cacheDir;
  env.allowRemoteModels = opts.allowDownload ?? true;
  const extract = await pipeline("feature-extraction", model, { dtype: "q8" });
  return {
    model,
    async embed(texts) {
      if (texts.length === 0) return [];
      const output = await extract(texts, { pooling: "mean", normalize: true });
      const [rows, dims] = output.dims;
      if (rows !== texts.length || dims === undefined) {
        throw new Error(`Unexpected embedding shape [${output.dims.join(", ")}]`);
      }
      const data = output.data as Float32Array;
      return Array.from({ length: rows }, (_, i) => data.slice(i * dims, (i + 1) * dims));
    },
  };
}
