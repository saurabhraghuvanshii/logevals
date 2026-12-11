import { resolve } from "node:path";
import { createTransformersEmbedder } from "@/core/embed/transformers";
import type { Embedder } from "@/core/embed/embedder";
import { getEnv } from "@/lib/env";
import { createChatClient, textCompleter } from "@/lib/gateway";
import type { ClusterDeps } from "./jobs/cluster";

/** Downloaded embedding models live here (git-ignored with the rest of data/). */
export const MODELS_CACHE_DIR = resolve("data/models-cache");

let embedder: Promise<Embedder> | undefined;

/** Real dependencies for the cluster job. The embedding model loads once per worker process. */
export function clusterDeps(): ClusterDeps {
  const env = getEnv();
  return {
    embeddingModel: env.EMBEDDING_MODEL,
    loadEmbedder: () => {
      embedder ??= createTransformersEmbedder(env.EMBEDDING_MODEL, MODELS_CACHE_DIR).catch(
        (err: unknown) => {
          embedder = undefined;
          throw err;
        },
      );
      return embedder;
    },
    complete: textCompleter(
      createChatClient({ baseURL: env.GATEWAY_BASE_URL, apiKey: env.GATEWAY_API_KEY }),
      env.LABELER_MODEL,
    ),
  };
}
