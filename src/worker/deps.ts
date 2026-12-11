import { resolve } from "node:path";
import { createTransformersEmbedder } from "@/core/embed/transformers";
import type { Embedder } from "@/core/embed/embedder";
import { getEnv } from "@/lib/env";
import { createChatClient, streamingTransport, textCompleter } from "@/lib/gateway";
import type { ClusterDeps } from "./jobs/cluster";
import type { ReplayDeps } from "./jobs/replay";
import { replayOne, REPLAY_DEFAULTS } from "@/core/replay/replayOne";
import type { JudgeCall } from "@/core/score/judge";
import { loadModelProfile } from "@/lib/models";
import type { ScoreDeps } from "./jobs/score";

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

/** Real dependencies for the replay job. The SDK does not retry; `replayOne` does. */
export function replayDeps(): ReplayDeps {
  const env = getEnv();
  const client = createChatClient({
    baseURL: env.GATEWAY_BASE_URL,
    apiKey: env.GATEWAY_API_KEY,
    maxRetries: 0,
    // Backstop only; replayOne enforces REPLAY_DEFAULTS.timeoutMs per attempt.
    timeoutMs: REPLAY_DEFAULTS.timeoutMs + 5_000,
  });
  return { transport: streamingTransport(client), concurrency: env.REPLAY_CONCURRENCY };
}

/**
 * Real dependencies for the score job. The judge is called like a replay (streamed,
 * retried, `usage.cost` recorded) on its own endpoint, at temperature 0. Its catalog
 * price comes from the active model profile, or is null if the catalog lacks it.
 */
export function scoreDeps(): ScoreDeps {
  const env = getEnv();
  const client = createChatClient({
    baseURL: env.JUDGE_BASE_URL,
    apiKey: env.JUDGE_API_KEY,
    maxRetries: 0,
    timeoutMs: REPLAY_DEFAULTS.timeoutMs + 5_000,
  });
  const transport = streamingTransport(client);
  const price = loadModelProfile(env.MODEL_PROFILE).catalog.models.find(
    (m) => m.id === env.JUDGE_MODEL,
  )?.pricing_usd_per_million;
  const toPrice = (v: string | undefined) => {
    const n = Number(v);
    return v === undefined || !Number.isFinite(n) ? null : n;
  };
  const model = {
    id: env.JUDGE_MODEL,
    supportsTools: false,
    supportsJsonMode: false,
    inputPricePerMTok: toPrice(price?.prompt),
    outputPricePerMTok: toPrice(price?.completion),
  };
  const judge: JudgeCall = async (messages, signal) => {
    const r = await replayOne(transport, { messages, temperature: 0 }, model, {
      timeoutMs: REPLAY_DEFAULTS.timeoutMs,
      signal,
    });
    return { text: r.output.content ?? "", costUsd: r.costUsd, catalogCostUsd: r.catalogCostUsd };
  };
  return { judge, judgeModel: env.JUDGE_MODEL, concurrency: env.REPLAY_CONCURRENCY };
}
