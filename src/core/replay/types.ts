import type { IncumbentOutput } from "@/core/ingest/types";

/** One streamed chat call. Implemented over the `openai` SDK in `src/lib/gateway.ts`. */
export type ChatStreamResponse = { headers: Headers; chunks: AsyncIterable<unknown> };
export type ChatTransport = (
  body: Record<string, unknown>,
  signal: AbortSignal,
) => Promise<ChatStreamResponse>;

/** An HTTP error from the gateway, as the transport reports it. */
export class GatewayHttpError extends Error {
  override readonly name = "GatewayHttpError";
  constructor(
    readonly status: number,
    readonly headers: Headers | null,
    readonly body: unknown,
    message: string,
  ) {
    super(message);
  }
}

/** The transport could not reach the gateway (DNS, refused, reset). */
export class GatewayConnectionError extends Error {
  override readonly name = "GatewayConnectionError";
}

export const replayErrorKinds = [
  "rate_limited",
  "insufficient_quota",
  "server_error",
  "bad_request",
  "auth",
  "not_found",
  "timeout",
  "connection",
  "stream_incomplete",
  "bad_response",
  "aborted",
] as const;
export type ReplayErrorKind = (typeof replayErrorKinds)[number];

export class ReplayError extends Error {
  override readonly name = "ReplayError";
  constructor(
    readonly kind: ReplayErrorKind,
    message: string,
    readonly retryable: boolean,
    /** From `retry-after`, when the gateway sent one. */
    readonly retryAfterMs: number | null = null,
  ) {
    super(message);
  }
  /** Our retries spent before this final error. Set by `replayWithRetries`. */
  retries = 0;
}

export type ReplayUsage = { promptTokens: number; completionTokens: number };

export type ReplayResult = {
  output: IncumbentOutput;
  finishReason: string;
  ttftMs: number | null;
  totalMs: number;
  usage: ReplayUsage | null;
  /** `usage.cost` from the gateway, USD. The real cost. */
  costUsd: number | null;
  /** Tokens x catalog prices, USD. `null` if a price or the usage is missing. */
  catalogCostUsd: number | null;
  /** Gateway and catalog cost differ by more than 5%. */
  costMismatch: boolean;
  /** `x-tm-attempts`: provider attempts inside the gateway (failover). */
  attempts: number | null;
  /** Our own retries of the whole request (429, 5xx, timeouts). */
  retries: number;
  /** `x-tm-dropped-params`. Non-empty means the replay is not the logged request. */
  droppedParams: string[];
};
