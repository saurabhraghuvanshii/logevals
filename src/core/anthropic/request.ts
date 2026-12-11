/**
 * Translates an OpenAI-style chat request (what `buildReplayBody` sends) into a
 * Claude Messages API request. Anything Claude cannot take as logged is removed
 * and named in `dropped`, so the replay is flagged as changed instead of silently
 * differing. Pure: no SDK or network here.
 */
import { z } from "zod";
import { messageText } from "../ingest/text";
import { chatMessageSchema, toolDefSchema, type ChatMessage } from "../ingest/types";

/** What a Claude model accepts, per model, from `models.direct.config.ts`. */
export type ClaudeApiRules = {
  /** `temperature` is accepted. Newer models reject sampling parameters with a 400. */
  sampling: boolean;
  /** `tool_choice` `any` / `tool` is accepted. Some newer models reject forced tool use. */
  forcedToolChoice: boolean;
  /** `output_config.format` (JSON Schema outputs) is supported. */
  structuredOutputs: boolean;
};

/** Claude requires `max_tokens`; logs do not carry it. Thinking tokens count against it. */
export const DEFAULT_MAX_TOKENS = 16_000;

const bodySchema = z.looseObject({
  model: z.string().min(1),
  messages: z.array(chatMessageSchema).min(1),
  tools: z.array(toolDefSchema).optional(),
  tool_choice: z.unknown().optional(),
  response_format: z.unknown().optional(),
  temperature: z.number().optional(),
});

export class UnsupportedRequestError extends Error {
  override readonly name = "UnsupportedRequestError";
}

type Block = Record<string, unknown>;
type ClaudeMessage = { role: "user" | "assistant"; content: string | Block[] };

function imageBlock(part: Record<string, unknown>): Block | null {
  const image = part.image_url;
  const url = typeof image === "string" ? image : (image as { url?: unknown } | undefined)?.url;
  if (typeof url !== "string") return null;
  const data = /^data:(image\/[a-z+]+);base64,(.+)$/i.exec(url);
  if (data) {
    return { type: "image", source: { type: "base64", media_type: data[1], data: data[2] } };
  }
  return { type: "image", source: { type: "url", url } };
}

function userContent(m: ChatMessage, dropped: Set<string>): string | Block[] {
  if (typeof m.content === "string") return m.content;
  if (!Array.isArray(m.content)) return "";
  const blocks: Block[] = [];
  for (const part of m.content) {
    if (part.type === "text" && typeof part.text === "string") {
      blocks.push({ type: "text", text: part.text });
    } else if (part.type === "image_url") {
      const block = imageBlock(part);
      if (block) blocks.push(block);
      else dropped.add("content_part");
    } else {
      dropped.add("content_part");
    }
  }
  return blocks;
}

/** Tool call IDs must match ^[a-zA-Z0-9_-]+$ on Claude. */
const safeId = (id: string | undefined, fallback: string) =>
  id && /^[a-zA-Z0-9_-]+$/.test(id) ? id : fallback;

function parseInput(args: string): Record<string, unknown> {
  if (args.trim() === "") return {};
  try {
    const value: unknown = JSON.parse(args);
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : { value };
  } catch {
    // Claude needs an object; keep the raw text so nothing is lost.
    return { _raw: args };
  }
}

function toClaudeMessages(messages: ChatMessage[], dropped: Set<string>) {
  const system: string[] = [];
  const out: ClaudeMessage[] = [];
  const ids = new Map<string, string>();
  let n = 0;
  for (const m of messages) {
    switch (m.role) {
      case "system":
      case "developer":
        system.push(messageText(m));
        break;
      case "user": {
        const content = userContent(m, dropped);
        if (content.length > 0) out.push({ role: "user", content });
        break;
      }
      case "assistant": {
        const blocks: Block[] = [];
        const text = messageText(m);
        if (text.trim()) blocks.push({ type: "text", text });
        for (const call of m.tool_calls ?? []) {
          const id = safeId(call.id, `toolu_${n++}`);
          if (call.id) ids.set(call.id, id);
          blocks.push({
            type: "tool_use",
            id,
            name: call.function.name,
            input: parseInput(call.function.arguments),
          });
        }
        if (blocks.length > 0) out.push({ role: "assistant", content: blocks });
        break;
      }
      case "tool": {
        const id = m.tool_call_id ? (ids.get(m.tool_call_id) ?? safeId(m.tool_call_id, "")) : "";
        if (!id) throw new UnsupportedRequestError("A tool message has no matching tool call ID");
        out.push({
          role: "user",
          content: [{ type: "tool_result", tool_use_id: id, content: messageText(m) }],
        });
        break;
      }
      case "function":
        // Legacy OpenAI function results have no call ID to pair with on Claude.
        out.push({ role: "user", content: `Function ${m.name ?? ""} returned: ${messageText(m)}` });
        dropped.add("function_message");
        break;
    }
  }
  if (out[0]?.role !== "user") {
    throw new UnsupportedRequestError("Claude needs the conversation to start with a user message");
  }
  return { system: system.join("\n\n"), messages: out };
}

function toolChoice(choice: unknown, rules: ClaudeApiRules, dropped: Set<string>) {
  if (choice === undefined || choice === "auto") return undefined;
  if (choice === "none") return { type: "none" };
  const forced =
    choice === "required"
      ? { type: "any" }
      : typeof choice === "object" && choice !== null
        ? { type: "tool", name: (choice as { function?: { name?: unknown } }).function?.name }
        : null;
  if (!forced || (forced.type === "tool" && typeof forced.name !== "string")) {
    dropped.add("tool_choice");
    return undefined;
  }
  if (!rules.forcedToolChoice) {
    dropped.add("tool_choice");
    return undefined;
  }
  return forced;
}

function outputConfig(responseFormat: unknown, rules: ClaudeApiRules, dropped: Set<string>) {
  if (responseFormat === undefined) return undefined;
  const rf = responseFormat as { type?: unknown; json_schema?: { schema?: unknown } };
  if (rf.type === "text") return undefined;
  if (rf.type === "json_schema" && rules.structuredOutputs && rf.json_schema?.schema) {
    return { format: { type: "json_schema", schema: rf.json_schema.schema } };
  }
  // `json_object` has no Claude equivalent; the prompt still asks for JSON.
  dropped.add("response_format");
  return undefined;
}

/**
 * The Claude request for one replay. Thinking and effort are left at each model's
 * default. Our own gateway fields (`stream_options`, `provider`) are not sent.
 */
export function toClaudeRequest(
  raw: Record<string, unknown>,
  rules: ClaudeApiRules,
  maxTokens = DEFAULT_MAX_TOKENS,
): { params: Record<string, unknown>; dropped: string[] } {
  const body = bodySchema.parse(raw);
  const dropped = new Set<string>();
  const { system, messages } = toClaudeMessages(body.messages, dropped);
  const tools = body.tools?.map((t) => ({
    name: t.function.name,
    ...(t.function.description ? { description: t.function.description } : {}),
    input_schema: t.function.parameters ?? { type: "object", properties: {} },
  }));
  const choice = toolChoice(body.tool_choice, rules, dropped);
  const output = outputConfig(body.response_format, rules, dropped);
  if (body.temperature !== undefined && !rules.sampling) dropped.add("temperature");
  return {
    params: {
      model: body.model,
      max_tokens: maxTokens,
      ...(system ? { system } : {}),
      messages,
      ...(tools && tools.length > 0 ? { tools } : {}),
      ...(choice ? { tool_choice: choice } : {}),
      ...(output ? { output_config: output } : {}),
      ...(body.temperature !== undefined && rules.sampling
        ? { temperature: body.temperature }
        : {}),
      stream: true,
    },
    dropped: [...dropped].sort(),
  };
}
