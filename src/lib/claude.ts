import Anthropic, {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
  APIUserAbortError,
} from "@anthropic-ai/sdk";
import type { ClaudeApiRules } from "@/core/anthropic/request";
import { toClaudeRequest, UnsupportedRequestError } from "@/core/anthropic/request";
import { toOpenAIChunks } from "@/core/anthropic/stream";
import type { Prices } from "@/core/replay/cost";
import {
  GatewayConnectionError,
  GatewayHttpError,
  ReplayError,
  type ChatTransport,
} from "@/core/replay/types";

/** What the transport needs per model: API rules and list prices. */
export type ClaudeModelInfo = ClaudeApiRules & Prices;

export class UnknownClaudeModelError extends Error {
  override readonly name = "UnknownClaudeModelError";
  constructor(readonly modelId: string) {
    super(`No API rules for ${modelId}. Add it to models.direct.config.ts.`);
  }
}

/** Claude API client. `replayOne` retries, so the SDK must not (maxRetries 0). */
export function createClaudeClient(opts: { apiKey: string; timeoutMs: number }) {
  return new Anthropic({ apiKey: opts.apiKey, maxRetries: 0, timeout: opts.timeoutMs });
}

function errorField(body: unknown, key: string): unknown {
  if (typeof body !== "object" || body === null) return undefined;
  const record = body as Record<string, unknown>;
  if (key in record) return record[key];
  return errorField(record.error, key);
}

/**
 * Maps SDK errors to what `replayOne` understands. An empty credit balance comes
 * back as 402 `billing_error`, or as a 400 that says so; both stop the run.
 */
export function mapClaudeError(err: unknown): unknown {
  if (err instanceof APIUserAbortError || err instanceof APIConnectionTimeoutError) return err;
  if (err instanceof APIConnectionError) return new GatewayConnectionError(err.message);
  if (err instanceof APIError && typeof err.status === "number") {
    const type = errorField(err.error, "type");
    const message = errorField(err.error, "message");
    const noCredit =
      err.status === 402 ||
      type === "billing_error" ||
      (err.status === 400 && typeof message === "string" && /credit balance/i.test(message));
    if (noCredit) {
      return new ReplayError("insufficient_quota", `HTTP ${err.status}: out of API credit`, false);
    }
    return new GatewayHttpError(err.status, err.headers ?? null, err.error, err.message);
  }
  return err;
}

async function* mapErrors(events: AsyncIterable<unknown>): AsyncIterable<unknown> {
  try {
    for await (const event of events) yield event;
  } catch (err) {
    throw mapClaudeError(err);
  }
}

/** What the transport calls; the SDK in production, a fake in tests. */
export type ClaudeStreamFn = (
  params: Record<string, unknown>,
  signal: AbortSignal,
) => Promise<{ headers: Headers; events: AsyncIterable<unknown> }>;

export function sdkStream(client: Anthropic): ClaudeStreamFn {
  return async (params, signal) => {
    // Params are built and validated by toClaudeRequest; the SDK's own types are stricter.
    const body = params as unknown as Anthropic.MessageCreateParamsStreaming;
    const { data, response } = await client.messages.create(body, { signal }).withResponse();
    return { headers: response.headers, events: data };
  };
}

/**
 * A ChatTransport over the Claude Messages API. Takes the same OpenAI-style body
 * as the gateway and returns OpenAI-style chunks. Request fields Claude cannot
 * take are dropped and reported in `x-tm-dropped-params`, the header the replay
 * engine already reads for RouterPlus. Cost is the list price times usage.
 */
export function claudeTransport(
  stream: ClaudeStreamFn,
  models: ReadonlyMap<string, ClaudeModelInfo>,
  maxTokens?: number,
): ChatTransport {
  return async (body, signal) => {
    const modelId = String(body.model);
    const info = models.get(modelId);
    if (!info) throw new UnknownClaudeModelError(modelId);
    let request: ReturnType<typeof toClaudeRequest>;
    try {
      request = toClaudeRequest(body, info, maxTokens);
    } catch (err) {
      if (err instanceof UnsupportedRequestError) {
        throw new ReplayError("bad_request", err.message, false);
      }
      throw err;
    }
    try {
      const res = await stream(request.params, signal);
      const headers = new Headers();
      const requestId = res.headers.get("request-id");
      if (requestId) headers.set("request-id", requestId);
      if (request.dropped.length > 0) headers.set("x-tm-dropped-params", request.dropped.join(","));
      return { headers, chunks: toOpenAIChunks(mapErrors(res.events), info) };
    } catch (err) {
      throw mapClaudeError(err);
    }
  };
}
