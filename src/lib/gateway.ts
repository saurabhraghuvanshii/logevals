import OpenAI from "openai";
import type { ChatComplete } from "@/core/cluster/label";

/** OpenAI-compatible client for the gateway. Base URL and key come from env, never code. */
export function createChatClient(opts: { baseURL: string; apiKey: string; timeoutMs?: number }) {
  return new OpenAI({
    baseURL: opts.baseURL,
    apiKey: opts.apiKey,
    maxRetries: 1,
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
