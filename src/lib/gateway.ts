import OpenAI, {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
  APIUserAbortError,
} from "openai";
import type { ChatCompletionCreateParamsStreaming } from "openai/resources/chat/completions";
import type { ChatComplete } from "@/core/cluster/label";
import { GatewayConnectionError, GatewayHttpError, type ChatTransport } from "@/core/replay/types";

/** OpenAI-compatible client for the gateway. Base URL and key come from env, never code. */
export function createChatClient(opts: {
  baseURL: string;
  apiKey: string;
  timeoutMs?: number;
  maxRetries?: number;
}) {
  return new OpenAI({
    baseURL: opts.baseURL,
    apiKey: opts.apiKey,
    maxRetries: opts.maxRetries ?? 1,
    timeout: opts.timeoutMs ?? 60_000,
  });
}

export class EmptyCompletionError extends Error {
  override readonly name = "EmptyCompletionError";
  constructor(readonly model: string) {
    super(`Model ${model} returned no text`);
  }
}

/** A deterministic, short text completion with one model. */
export function textCompleter(
  client: OpenAI,
  model: string,
  opts: { maxTokens?: number; signal?: AbortSignal } = {},
): ChatComplete {
  return async (messages) => {
    const res = await client.chat.completions.create(
      { model, messages, temperature: 0, max_tokens: opts.maxTokens ?? 300 },
      opts.signal ? { signal: opts.signal } : {},
    );
    const text = res.choices[0]?.message.content;
    if (!text) throw new EmptyCompletionError(model);
    return text;
  };
}

function mapSdkError(err: unknown): unknown {
  if (err instanceof APIUserAbortError || err instanceof APIConnectionTimeoutError) return err;
  if (err instanceof APIConnectionError) return new GatewayConnectionError(err.message);
  if (err instanceof APIError && typeof err.status === "number") {
    return new GatewayHttpError(err.status, err.headers ?? null, err.error, err.message);
  }
  return err;
}

async function* mapStreamErrors(chunks: AsyncIterable<unknown>): AsyncIterable<unknown> {
  try {
    for await (const chunk of chunks) yield chunk;
  } catch (err) {
    throw mapSdkError(err);
  }
}

/**
 * Streaming transport for replays. Use a client with `maxRetries: 0`: `replayOne`
 * retries itself and counts each retry. SDK errors, including ones raised mid-stream,
 * are mapped to gateway errors; aborts and timeouts are left to the caller's signal.
 */
export function streamingTransport(client: OpenAI): ChatTransport {
  return async (body, signal) => {
    try {
      // The body carries RouterPlus's `provider` field, which the SDK types do not know.
      const params = body as unknown as ChatCompletionCreateParamsStreaming;
      const { data, response } = await client.chat.completions
        .create(params, { signal })
        .withResponse();
      return { headers: response.headers, chunks: mapStreamErrors(data) };
    } catch (err) {
      throw mapSdkError(err);
    }
  };
}
