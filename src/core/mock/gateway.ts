/**
 * Pure logic of the mock gateway (`scripts/mock-gateway.ts` is the HTTP shell).
 * OpenAI-compatible chat completions for `mock/*` models, with RouterPlus-style
 * `usage.cost`, `x-tm-attempts` and `x-tm-dropped-params`. Everything here is
 * deterministic for the same request.
 */
import { z } from "zod";
import { canonicalJson } from "../ingest/hash";
import { messageText } from "../ingest/text";
import { chatMessageSchema, type IncumbentOutput } from "../ingest/types";
import type { ModelCatalog } from "../models/catalog";
import { hashString } from "../random";
import { MOCK_BEHAVIOUR, type MockModelBehaviour } from "./behaviour";
import { mockJudgeReply } from "./judge";
import { detectSyntheticTask, oracleAnswer } from "./oracle";
import {
  COOKING_SYSTEM,
  INVOICE_SYSTEM,
  ORDERS_SYSTEM,
  TRIAGE_LABELS,
  TRIAGE_SYSTEM,
  type SyntheticTask,
} from "./synthetic";

/** Top-level request keys the mock accepts; others are dropped and reported, like RouterPlus. */
const KNOWN_KEYS = new Set([
  "model",
  "messages",
  "tools",
  "tool_choice",
  "response_format",
  "temperature",
  "top_p",
  "max_tokens",
  "max_completion_tokens",
  "stream",
  "stream_options",
  "provider",
  "seed",
  "stop",
  "n",
]);

export const mockRequestSchema = z.looseObject({
  model: z.string().min(1),
  messages: z.array(chatMessageSchema).min(1),
  tools: z.array(z.unknown()).optional(),
  response_format: z.unknown().optional(),
  stream: z.boolean().optional(),
  provider: z.looseObject({ require_parameters: z.boolean().optional() }).optional(),
});
export type MockRequest = z.infer<typeof mockRequestSchema>;

export type MockPrice = { input: number; output: number } | null;

/** A number in [0, 1) from a key: the mock's only source of "randomness". */
export function unit(key: string): number {
  return hashString(key) / 2 ** 32;
}

const estimateTokens = (text: string) => Math.max(1, Math.ceil(text.length / 4));

function rotate<T>(items: readonly T[], current: T, by: number): T {
  const i = items.indexOf(current);
  return items[(i + 1 + (by % (items.length - 1))) % items.length] as T;
}

/** A plausible wrong answer for a synthetic task. */
function degrade(task: SyntheticTask, good: IncumbentOutput, key: string): IncumbentOutput {
  const u = unit(`${key}|how`);
  switch (task) {
    case "triage": {
      const label = (good.content ?? "other") as (typeof TRIAGE_LABELS)[number];
      return { content: rotate(TRIAGE_LABELS, label, Math.floor(u * 10)), toolCalls: [] };
    }
    case "invoice": {
      const fields = JSON.parse(good.content ?? "{}") as Record<string, unknown>;
      if (u < 0.4) return { content: `Here is the data: ${JSON.stringify(fields)}`, toolCalls: [] };
      if (u < 0.7) {
        const { date: _date, ...rest } = fields;
        return { content: JSON.stringify(rest), toolCalls: [] };
      }
      const total = typeof fields.total === "number" ? fields.total : 0;
      return {
        content: JSON.stringify({ ...fields, total: Math.round(total * 10) / 100 }),
        toolCalls: [],
      };
    }
    case "orders": {
      const call = good.toolCalls[0];
      if (!call || u < 0.5) {
        return {
          content: "I'm not able to look that up right now. Please try again later.",
          toolCalls: [],
        };
      }
      const wrong = call.function.name === "get_order_status" ? "cancel_order" : "get_order_status";
      return {
        content: null,
        toolCalls: [{ ...call, function: { ...call.function, name: wrong } }],
      };
    }
    case "cooking":
      return {
        content: "It depends on the recipe. Cook it until it looks done and season to taste.",
        toolCalls: [],
      };
  }
}

const LABELS: [string, string, string][] = [
  [
    TRIAGE_SYSTEM.slice(0, 60),
    "Support ticket triage",
    "Sorts customer support messages into one of five labels.",
  ],
  [
    INVOICE_SYSTEM.slice(0, 60),
    "Invoice data extraction",
    "Pulls vendor, number, date and total from invoice text as JSON.",
  ],
  [
    ORDERS_SYSTEM.slice(0, 60),
    "Order lookup with tools",
    "Calls order and shipment tools for customers who give an ID.",
  ],
  [
    COOKING_SYSTEM.slice(0, 60),
    "Home cooking Q&A",
    "Answers cooking questions with practical steps, sometimes in Hinglish.",
  ],
];

/** The mock labeller names a cluster from the system prompts quoted in its examples. */
function labelAnswer(messages: MockRequest["messages"]): string {
  const text = messages.map(messageText).join("\n");
  const hit = LABELS.find(([needle]) => text.includes(needle));
  const [, label, description] = hit ?? [
    "",
    "General requests",
    "Requests without a recognised task.",
  ];
  return JSON.stringify({ label, description });
}

/** The answer a mock model gives. Deterministic per model and request. */
export function mockAnswer(modelId: string, request: MockRequest): IncumbentOutput {
  if (modelId === "mock/labeler") return { content: labelAnswer(request.messages), toolCalls: [] };
  if (modelId === "mock/judge") {
    return { content: mockJudgeReply(request.messages, unit), toolCalls: [] };
  }
  const behaviour = MOCK_BEHAVIOUR[modelId];
  const task = detectSyntheticTask(request.messages);
  const good = oracleAnswer(request.messages);
  if (!behaviour || !task || !good) {
    return { content: `Mock answer from ${modelId}.`, toolCalls: [] };
  }
  const key = `${modelId}|${canonicalJson(request.messages)}`;
  return unit(key) < behaviour.quality[task] ? good : degrade(task, good, key);
}

export type MockPlan =
  | { kind: "error"; status: number; body: unknown; headers?: Record<string, string> }
  | {
      kind: "ok";
      output: IncumbentOutput;
      usage: {
        prompt_tokens: number;
        completion_tokens: number;
        total_tokens: number;
        cost?: number;
      };
      headers: Record<string, string>;
      ttftMs: number;
      totalMs: number;
      /** For logs: the task, never the text. */
      task: SyntheticTask | null;
    };

const apiError = (status: number, code: string, message: string, extra: object = {}): MockPlan => ({
  kind: "error",
  status,
  body: { error: { message, code, ...extra } },
});

/**
 * Decides the whole response for one request: error or answer, usage, cost,
 * headers and timing. `firstTry` lets the server fail a request once with a
 * transient 503 and succeed on the retry.
 */
export function planMockResponse(
  raw: unknown,
  prices: ReadonlyMap<string, MockPrice>,
  opts: { firstTry: boolean; latencyScale: number },
): MockPlan {
  const parsed = mockRequestSchema.safeParse(raw);
  if (!parsed.success) return apiError(400, "invalid_request", "Invalid chat completion request");
  const request = parsed.data;
  const behaviour: MockModelBehaviour | undefined = MOCK_BEHAVIOUR[request.model];
  if (!behaviour || !prices.has(request.model)) {
    return apiError(404, "model_not_found", `Unknown model ${request.model}`);
  }

  const dropped = Object.keys(request).filter((k) => !KNOWN_KEYS.has(k));
  const needsTools = (request.tools?.length ?? 0) > 0;
  const rf = request.response_format as { type?: unknown } | undefined;
  const needsJson = rf?.type === "json_object" || rf?.type === "json_schema";
  const unsupported = [
    ...(needsTools && !behaviour.supportsTools ? ["tools"] : []),
    ...(needsJson && !behaviour.supportsJsonMode ? ["response_format"] : []),
  ];
  if (unsupported.length > 0) {
    if (request.provider?.require_parameters) {
      return apiError(
        400,
        "no_provider_supports_parameters",
        `No provider for ${request.model} supports: ${unsupported.join(", ")}`,
      );
    }
    dropped.push(...unsupported);
  }

  const key = `${request.model}|${canonicalJson(request.messages)}`;
  if (opts.firstTry && unit(`${key}|503`) < 0.03) {
    return apiError(503, "provider_unavailable", "Upstream provider unavailable", {
      metadata: { retryable: true },
    });
  }

  const effective: MockRequest = unsupported.includes("tools")
    ? { ...request, tools: [] }
    : request;
  const output = mockAnswer(request.model, effective);
  const promptTokens = estimateTokens(
    canonicalJson(request.messages) + canonicalJson(request.tools ?? []),
  );
  const completionTokens = estimateTokens((output.content ?? "") + canonicalJson(output.toolCalls));
  const price = prices.get(request.model) ?? null;
  const cost = price
    ? (promptTokens * price.input + completionTokens * price.output) / 1_000_000
    : undefined;
  const attempts = unit(`${key}|failover`) < 0.05 ? 2 : 1;
  const ttftMs =
    Math.round(behaviour.ttftMs * (0.8 + 0.4 * unit(`${key}|ttft`)) * opts.latencyScale) * attempts;
  return {
    kind: "ok",
    output,
    usage: {
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: promptTokens + completionTokens,
      ...(cost === undefined ? {} : { cost }),
    },
    headers: {
      "x-tm-attempts": String(attempts),
      ...(dropped.length > 0 ? { "x-tm-dropped-params": dropped.join(",") } : {}),
    },
    ttftMs,
    totalMs: ttftMs + Math.round(completionTokens * behaviour.msPerToken * opts.latencyScale),
    task: detectSyntheticTask(request.messages),
  };
}

/** Lookup of mock prices from the catalog; null price = model has no published price. */
export function mockPrices(catalog: Pick<ModelCatalog, "models">): Map<string, MockPrice> {
  return new Map(
    catalog.models.map((m) => {
      const p = m.pricing_usd_per_million;
      return [
        m.id,
        p?.prompt && p.completion
          ? { input: Number(p.prompt), output: Number(p.completion) }
          : null,
      ];
    }),
  );
}
