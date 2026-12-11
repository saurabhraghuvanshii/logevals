/**
 * Turns Claude Messages stream events into OpenAI-style chunks, so the replay
 * engine reads Claude exactly like the gateway. Thinking blocks are skipped
 * (their tokens are still in `output_tokens` and billed). The final usage chunk
 * carries `cost`, computed from the model's list price, because the Claude API
 * does not return a cost.
 */
import { z } from "zod";
import type { Prices } from "../replay/cost";

const eventSchema = z.discriminatedUnion("type", [
  z.looseObject({
    type: z.literal("message_start"),
    message: z.looseObject({
      usage: z
        .looseObject({
          input_tokens: z.number().nullish(),
          cache_creation_input_tokens: z.number().nullish(),
          cache_read_input_tokens: z.number().nullish(),
          output_tokens: z.number().nullish(),
        })
        .nullish(),
    }),
  }),
  z.looseObject({
    type: z.literal("content_block_start"),
    index: z.number(),
    content_block: z.looseObject({
      type: z.string(),
      id: z.string().optional(),
      name: z.string().optional(),
    }),
  }),
  z.looseObject({
    type: z.literal("content_block_delta"),
    index: z.number(),
    delta: z.looseObject({
      type: z.string(),
      text: z.string().optional(),
      partial_json: z.string().optional(),
    }),
  }),
  z.looseObject({ type: z.literal("content_block_stop"), index: z.number() }),
  z.looseObject({
    type: z.literal("message_delta"),
    delta: z.looseObject({ stop_reason: z.string().nullish() }),
    usage: z
      .looseObject({ input_tokens: z.number().nullish(), output_tokens: z.number().nullish() })
      .nullish(),
  }),
  z.looseObject({ type: z.literal("message_stop") }),
  z.looseObject({ type: z.literal("ping") }),
]);

/** Claude stop reasons as OpenAI finish reasons; unknown ones pass through. */
export function finishReason(stopReason: string): string {
  switch (stopReason) {
    case "end_turn":
    case "stop_sequence":
    case "pause_turn":
      return "stop";
    case "tool_use":
      return "tool_calls";
    case "max_tokens":
      return "length";
    case "refusal":
      return "content_filter";
    default:
      return stopReason;
  }
}

/** Unknown event types (new API features) are ignored, not fatal. */
const KNOWN = new Set([
  "message_start",
  "content_block_start",
  "content_block_delta",
  "content_block_stop",
  "message_delta",
  "message_stop",
  "ping",
]);

export async function* toOpenAIChunks(
  events: AsyncIterable<unknown>,
  prices: Prices,
): AsyncIterable<unknown> {
  let inputTokens = 0;
  let outputTokens = 0;
  let stopReason: string | null = null;
  /** Claude content block index -> OpenAI tool call index. */
  const toolIndex = new Map<number, number>();
  const choice = (delta: object, finish: string | null = null) => ({
    choices: [{ index: 0, delta, ...(finish ? { finish_reason: finish } : {}) }],
  });

  for await (const raw of events) {
    const type = (raw as { type?: unknown } | null)?.type;
    if (typeof type !== "string" || !KNOWN.has(type)) continue;
    const event = eventSchema.parse(raw);
    switch (event.type) {
      case "message_start": {
        const u = event.message.usage;
        inputTokens =
          (u?.input_tokens ?? 0) +
          (u?.cache_creation_input_tokens ?? 0) +
          (u?.cache_read_input_tokens ?? 0);
        outputTokens = u?.output_tokens ?? 0;
        break;
      }
      case "content_block_start":
        if (event.content_block.type === "tool_use") {
          const index = toolIndex.size;
          toolIndex.set(event.index, index);
          yield choice({
            tool_calls: [
              {
                index,
                id: event.content_block.id ?? `toolu_${index}`,
                type: "function",
                function: { name: event.content_block.name ?? "", arguments: "" },
              },
            ],
          });
        }
        break;
      case "content_block_delta":
        if (event.delta.type === "text_delta" && event.delta.text) {
          yield choice({ content: event.delta.text });
        } else if (event.delta.type === "input_json_delta") {
          const index = toolIndex.get(event.index);
          if (index !== undefined && event.delta.partial_json) {
            yield choice({
              tool_calls: [{ index, function: { arguments: event.delta.partial_json } }],
            });
          }
        }
        break;
      case "message_delta":
        if (event.delta.stop_reason) stopReason = event.delta.stop_reason;
        // Usage in message_delta is cumulative.
        if (typeof event.usage?.output_tokens === "number")
          outputTokens = event.usage.output_tokens;
        if (typeof event.usage?.input_tokens === "number" && event.usage.input_tokens > 0) {
          inputTokens = Math.max(inputTokens, event.usage.input_tokens);
        }
        break;
      case "message_stop": {
        if (stopReason) yield choice({}, finishReason(stopReason));
        const { inputPricePerMTok: inP, outputPricePerMTok: outP } = prices;
        const cost =
          inP === null || outP === null
            ? undefined
            : (inputTokens * inP + outputTokens * outP) / 1_000_000;
        yield {
          choices: [],
          usage: {
            prompt_tokens: inputTokens,
            completion_tokens: outputTokens,
            ...(cost === undefined ? {} : { cost }),
          },
        };
        break;
      }
      case "content_block_stop":
      case "ping":
        break;
    }
  }
}
