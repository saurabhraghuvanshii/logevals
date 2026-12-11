import { resolve } from "node:path";
import type { ChatComplete } from "@/core/cluster/label";
import { createTransformersEmbedder } from "@/core/embed/transformers";
import type { Embedder } from "@/core/embed/embedder";
import { replayOne, REPLAY_DEFAULTS } from "@/core/replay/replayOne";
import type { ChatTransport } from "@/core/replay/types";
import type { JudgeCall } from "@/core/score/judge";
import { claudeTransport, createClaudeClient, sdkStream, type ClaudeModelInfo } from "@/lib/claude";
import { getEnv, type Env } from "@/lib/env";
import { createChatClient, streamingTransport, textCompleter } from "@/lib/gateway";
import { loadModelProfile } from "@/lib/models";
import { directModelRules } from "../../models.direct.config";
import type { ClusterDeps } from "./jobs/cluster";
import type { ReplayDeps } from "./jobs/replay";
import type { ScoreDeps } from "./jobs/score";

/** Downloaded embedding models live here (git-ignored with the rest of data/). */
export const MODELS_CACHE_DIR = resolve("data/models-cache");

// Backstop only; replayOne enforces REPLAY_DEFAULTS.timeoutMs per attempt.
const CLIENT_TIMEOUT_MS = REPLAY_DEFAULTS.timeoutMs + 5_000;

let embedder: Promise<Embedder> | undefined;

const toPrice = (v: string | undefined) => {
  const n = Number(v);
  return v === undefined || !Number.isFinite(n) ? null : n;
};

/** Gateway or judge setting outside the direct profile, where env validation requires it. */
function need(value: string | undefined, name: string): string {
  if (value === undefined) throw new Error(`${name} is missing`);
  return value;
}

/** List price of a model in the active profile's catalog; null when the catalog lacks it. */
function pricesFor(env: Env, modelId: string) {
  const price = loadModelProfile(env.MODEL_PROFILE).catalog.models.find(
    (m) => m.id === modelId,
  )?.pricing_usd_per_million;
  return {
    inputPricePerMTok: toPrice(price?.prompt),
    outputPricePerMTok: toPrice(price?.completion),
  };
}

/** The Claude API as a transport, for every model with rules in models.direct.config.ts. */
export function directTransport(env: Env): ChatTransport {
  const models = new Map<string, ClaudeModelInfo>(
    Object.entries(directModelRules).map(([id, rules]) => [
      id,
      { ...rules, ...pricesFor(env, id) },
    ]),
  );
  const client = createClaudeClient({
    apiKey: need(env.ANTHROPIC_API_KEY, "ANTHROPIC_API_KEY"),
    timeoutMs: CLIENT_TIMEOUT_MS,
  });
  return claudeTransport(sdkStream(client), models);
}

/** One short text answer from `model` over a transport, retried like a replay. */
function transportCall(env: Env, transport: ChatTransport, modelId: string) {
  const model = {
    id: modelId,
    supportsTools: false,
    supportsJsonMode: false,
    ...pricesFor(env, modelId),
  };
  return (
    messages: { role: "system" | "user" | "assistant"; content: string }[],
    signal: AbortSignal,
  ) =>
    replayOne(transport, { messages, temperature: 0 }, model, {
      timeoutMs: REPLAY_DEFAULTS.timeoutMs,
      signal,
    });
}

/** Real dependencies for the cluster job. The embedding model loads once per worker process. */
export function clusterDeps(): ClusterDeps {
  const env = getEnv();
  let complete: ChatComplete;
  if (env.MODEL_PROFILE === "direct") {
    const call = transportCall(env, directTransport(env), env.LABELER_MODEL);
    complete = async (messages) =>
      (await call(messages, new AbortController().signal)).output.content ?? "";
  } else {
    complete = textCompleter(
      createChatClient({
        baseURL: need(env.GATEWAY_BASE_URL, "GATEWAY_BASE_URL"),
        apiKey: need(env.GATEWAY_API_KEY, "GATEWAY_API_KEY"),
      }),
      env.LABELER_MODEL,
    );
  }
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
    complete,
  };
}

/** Real dependencies for the replay job. The SDK does not retry; `replayOne` does. */
export function replayDeps(): ReplayDeps {
  const env = getEnv();
  if (env.MODEL_PROFILE === "direct") {
    return { transport: directTransport(env), concurrency: env.REPLAY_CONCURRENCY };
  }
  const client = createChatClient({
    baseURL: need(env.GATEWAY_BASE_URL, "GATEWAY_BASE_URL"),
    apiKey: need(env.GATEWAY_API_KEY, "GATEWAY_API_KEY"),
    maxRetries: 0,
    timeoutMs: CLIENT_TIMEOUT_MS,
  });
  return { transport: streamingTransport(client), concurrency: env.REPLAY_CONCURRENCY };
}

/**
 * Real dependencies for the score job. The judge is called like a replay (streamed,
 * retried, cost recorded) at temperature 0: on the Claude API in the direct profile,
 * otherwise on its own endpoint (JUDGE_BASE_URL). Its price comes from the active
 * profile's catalog, or is null if the catalog lacks it.
 */
export function scoreDeps(): ScoreDeps {
  const env = getEnv();
  const transport =
    env.MODEL_PROFILE === "direct"
      ? directTransport(env)
      : streamingTransport(
          createChatClient({
            baseURL: need(env.JUDGE_BASE_URL, "JUDGE_BASE_URL"),
            apiKey: need(env.JUDGE_API_KEY, "JUDGE_API_KEY"),
            maxRetries: 0,
            timeoutMs: CLIENT_TIMEOUT_MS,
          }),
        );
  const call = transportCall(env, transport, env.JUDGE_MODEL);
  const judge: JudgeCall = async (messages, signal) => {
    const r = await call(messages, signal);
    return { text: r.output.content ?? "", costUsd: r.costUsd, catalogCostUsd: r.catalogCostUsd };
  };
  return { judge, judgeModel: env.JUDGE_MODEL, concurrency: env.REPLAY_CONCURRENCY };
}
