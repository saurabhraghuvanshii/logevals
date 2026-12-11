import { z } from "zod";
import type { IncumbentOutput, ToolCall } from "@/core/ingest/types";
import { ReplayError, type ReplayUsage } from "./types";

const chunkSchema = z.looseObject({
  choices: z
    .array(
      z.looseObject({
        index: z.number().optional(),
        delta: z
          .looseObject({
            content: z.string().nullish(),
            tool_calls: z
              .array(
                z.looseObject({
                  index: z.number(),
                  id: z.string().nullish(),
                  type: z.string().nullish(),
                  function: z
                    .looseObject({ name: z.string().nullish(), arguments: z.string().nullish() })
                    .nullish(),
                }),
              )
              .nullish(),
          })
          .nullish(),
        finish_reason: z.string().nullish(),
      }),
    )
    .default([]),
  usage: z
    .looseObject({
      prompt_tokens: z.number().nullish(),
      completion_tokens: z.number().nullish(),
      cost: z.number().nullish(),
    })
    .nullish(),
});

export type StreamResult = {
  output: IncumbentOutput;
  finishReason: string;
  usage: ReplayUsage | null;
  costUsd: number | null;
};

/**
 * Joins streamed chunks into one assistant message. Calls `onFirstToken` once,
 * on the first chunk that carries content or a tool call. A stream without a
 * `finish_reason` ended early and is an error.
 */
export async function readStream(
  chunks: AsyncIterable<unknown>,
  onFirstToken: () => void,
): Promise<StreamResult> {
  let content = "";
  let sawContent = false;
  let finishReason: string | null = null;
  let usage: ReplayUsage | null = null;
  let costUsd: number | null = null;
  let first = true;
  const calls = new Map<number, { id: string; name: string; arguments: string }>();

  for await (const raw of chunks) {
    const parsed = chunkSchema.safeParse(raw);
    if (!parsed.success) throw new ReplayError("bad_response", "Malformed stream chunk", false);
    const chunk = parsed.data;
    for (const choice of chunk.choices) {
      if ((choice.index ?? 0) !== 0) continue;
      const delta = choice.delta;
      if (delta?.content) {
        content += delta.content;
        sawContent = true;
      }
      for (const tc of delta?.tool_calls ?? []) {
        const call = calls.get(tc.index) ?? { id: "", name: "", arguments: "" };
        if (tc.id) call.id = tc.id;
        if (tc.function?.name) call.name += tc.function.name;
        if (tc.function?.arguments) call.arguments += tc.function.arguments;
        calls.set(tc.index, call);
      }
      if (first && (delta?.content || (delta?.tool_calls?.length ?? 0) > 0)) {
        first = false;
        onFirstToken();
      }
      if (choice.finish_reason) finishReason = choice.finish_reason;
    }
    if (chunk.usage) {
      const { prompt_tokens: p, completion_tokens: c, cost } = chunk.usage;
      if (typeof p === "number" && typeof c === "number")
        usage = { promptTokens: p, completionTokens: c };
      if (typeof cost === "number") costUsd = cost;
    }
  }

  if (!finishReason) {
    throw new ReplayError("stream_incomplete", "Stream ended without a finish_reason", true);
  }
  const toolCalls: ToolCall[] = [...calls.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, c]) => ({
      id: c.id,
      type: "function" as const,
      function: { name: c.name, arguments: c.arguments },
    }));
  return {
    output: { content: sawContent ? content : null, toolCalls },
    finishReason,
    usage,
    costUsd,
  };
}
