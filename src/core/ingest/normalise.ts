import { z } from "zod";
import { recordHash } from "./hash";
import { detectTaskKind } from "./taskKind";
import { estimateCompletionTokens, estimatePromptTokens } from "./tokens";
import {
  chatMessageSchema,
  IngestRejection,
  toolCallSchema,
  toolDefSchema,
  type IncumbentOutput,
  type NormalisedRecord,
  type ReplayableRequest,
} from "./types";

const optionalNumber = z.number().finite().nonnegative().nullish();

const requestSchema = z.looseObject({
  model: z.string().optional(),
  messages: z.array(chatMessageSchema),
  tools: z.array(toolDefSchema).optional(),
  tool_choice: z.unknown().optional(),
  response_format: z.unknown().optional(),
  temperature: z.number().optional(),
});

const outputMessageSchema = z.looseObject({
  content: z.union([z.string(), z.null()]).optional(),
  tool_calls: z.array(toolCallSchema).nullish(),
});

const usageSchema = z
  .looseObject({ prompt_tokens: optionalNumber, completion_tokens: optionalNumber })
  .nullish();

const idSchema = z.union([z.string(), z.number()]).nullish();
const timestampSchema = z.union([z.string(), z.number()]).nullish();

/** Shape A: wrapped request/response. */
export const wrappedSchema = z.looseObject({
  id: idSchema,
  timestamp: timestampSchema,
  model: z.string().optional(),
  request: requestSchema,
  response: z.looseObject({
    model: z.string().optional(),
    choices: z.array(
      z.looseObject({ message: outputMessageSchema.optional(), delta: z.unknown().optional() }),
    ),
    usage: usageSchema,
  }),
  usage: usageSchema,
  latency_ms: optionalNumber,
});

/** Shape B: flat messages + output. */
export const flatSchema = z.looseObject({
  id: idSchema,
  timestamp: timestampSchema,
  model: z.string().optional(),
  messages: z.array(chatMessageSchema),
  tools: z.array(toolDefSchema).optional(),
  tool_choice: z.unknown().optional(),
  response_format: z.unknown().optional(),
  temperature: z.number().optional(),
  output: z.union([z.string(), outputMessageSchema]),
  usage: usageSchema,
  latency_ms: optionalNumber,
});

function parseTimestamp(value: string | number | null | undefined): Date | null {
  if (value === null || value === undefined) return null;
  // Numbers below 1e12 are seconds, otherwise milliseconds.
  const date =
    typeof value === "number" ? new Date(value < 1e12 ? value * 1000 : value) : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function isStreamingFragment(raw: unknown): boolean {
  if (typeof raw !== "object" || raw === null) return false;
  const obj = raw as Record<string, unknown>;
  if (obj.object === "chat.completion.chunk") return true;
  const response = obj.response;
  if (typeof response === "object" && response !== null) {
    const r = response as Record<string, unknown>;
    if (r.object === "chat.completion.chunk") return true;
    if (
      Array.isArray(r.choices) &&
      r.choices.some(
        (c) => typeof c === "object" && c !== null && "delta" in c && !("message" in c),
      )
    ) {
      return true;
    }
  }
  return false;
}

type Parsed = {
  externalId: string | null;
  ts: Date | null;
  model: string | undefined;
  request: ReplayableRequest;
  output: IncumbentOutput;
  promptTokens: number | null;
  completionTokens: number | null;
  latencyMs: number | null;
};

function buildRequest(src: {
  messages: ReplayableRequest["messages"];
  tools?: ReplayableRequest["tools"] | undefined;
  tool_choice?: unknown;
  response_format?: unknown;
  temperature?: number | undefined;
}): ReplayableRequest {
  const request: ReplayableRequest = { messages: src.messages };
  if (src.tools && src.tools.length > 0) request.tools = src.tools;
  if (src.tool_choice !== undefined) request.toolChoice = src.tool_choice;
  if (src.response_format !== undefined) request.responseFormat = src.response_format;
  if (src.temperature !== undefined) request.temperature = src.temperature;
  return request;
}

function toOutput(
  message: z.infer<typeof outputMessageSchema> | string | undefined,
): IncumbentOutput {
  if (message === undefined) return { content: null, toolCalls: [] };
  if (typeof message === "string") return { content: message, toolCalls: [] };
  return { content: message.content ?? null, toolCalls: message.tool_calls ?? [] };
}

function parseShape(raw: unknown): Parsed {
  const wrapped = wrappedSchema.safeParse(raw);
  if (wrapped.success) {
    const d = wrapped.data;
    const usage = d.usage ?? d.response.usage;
    return {
      externalId: d.id == null ? null : String(d.id),
      ts: parseTimestamp(d.timestamp),
      model: d.model ?? d.request.model ?? d.response.model,
      request: buildRequest(d.request),
      output: toOutput(d.response.choices[0]?.message),
      promptTokens: usage?.prompt_tokens ?? null,
      completionTokens: usage?.completion_tokens ?? null,
      latencyMs: d.latency_ms ?? null,
    };
  }
  const flat = flatSchema.safeParse(raw);
  if (flat.success) {
    const d = flat.data;
    return {
      externalId: d.id == null ? null : String(d.id),
      ts: parseTimestamp(d.timestamp),
      model: d.model,
      request: buildRequest(d),
      output: toOutput(d.output),
      promptTokens: d.usage?.prompt_tokens ?? null,
      completionTokens: d.usage?.completion_tokens ?? null,
      latencyMs: d.latency_ms ?? null,
    };
  }
  throw new IngestRejection("unknown_shape");
}

export type NormaliseOptions = { maxTokens: number };
export const DEFAULT_MAX_RECORD_TOKENS = 32_000;

/** Parses one raw log object. Throws IngestRejection with a reason; never includes content. */
export function normalise(
  raw: unknown,
  options: NormaliseOptions = { maxTokens: DEFAULT_MAX_RECORD_TOKENS },
): NormalisedRecord {
  if (isStreamingFragment(raw)) throw new IngestRejection("streaming_fragment");
  const p = parseShape(raw);
  if (!p.model) throw new IngestRejection("missing_model");
  if (p.request.messages.length === 0) throw new IngestRejection("no_messages");
  const hasContent = (p.output.content ?? "").trim().length > 0;
  if (!hasContent && p.output.toolCalls.length === 0) throw new IngestRejection("empty_output");

  const tokensEstimated = p.promptTokens === null || p.completionTokens === null;
  const promptTokens = p.promptTokens ?? estimatePromptTokens(p.request.messages, p.request.tools);
  const completionTokens = p.completionTokens ?? estimateCompletionTokens(p.output);
  if (promptTokens + completionTokens > options.maxTokens)
    throw new IngestRejection("too_many_tokens");

  return {
    externalId: p.externalId,
    ts: p.ts,
    incumbentModel: p.model,
    request: p.request,
    incumbentOutput: p.output,
    usage: { promptTokens, completionTokens },
    tokensEstimated,
    latencyMs: p.latencyMs,
    taskKind: detectTaskKind(p.request, p.output),
    hash: recordHash(p.model, p.request.messages, p.request.tools),
  };
}

/** Parses one JSONL line. */
export function normaliseLine(line: string, options?: NormaliseOptions): NormalisedRecord {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    throw new IngestRejection("invalid_json");
  }
  return normalise(raw, options);
}
