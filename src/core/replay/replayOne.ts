import { setTimeout as sleep } from "node:timers/promises";
import pRetry from "p-retry";
import type { ReplayableRequest } from "@/core/ingest/types";
import { catalogCost, costsDisagree, type Prices } from "./cost";
import { parseGatewayHeaders, parseRetryAfter } from "./headers";
import { buildReplayBody, type ReplayModel } from "./request";
import { readStream } from "./stream";
import {
  GatewayConnectionError,
  GatewayHttpError,
  ReplayError,
  type ChatTransport,
  type ReplayResult,
} from "./types";

export type ReplayOptions = {
  timeoutMs: number;
  /** Aborts the whole run. */
  signal: AbortSignal;
  retries?: number;
  /** First backoff delay; doubles each retry, with jitter. */
  minRetryMs?: number;
  maxRetryMs?: number;
  /** Clock in ms, injectable for tests. */
  now?: () => number;
  wait?: (ms: number, signal: AbortSignal) => Promise<unknown>;
};

export const REPLAY_DEFAULTS = {
  timeoutMs: 60_000,
  retries: 4,
  minRetryMs: 1000,
  maxRetryMs: 30_000,
};

function errorField(body: unknown, key: string): unknown {
  if (typeof body !== "object" || body === null) return undefined;
  const record = body as Record<string, unknown>;
  if (key in record) return record[key];
  return errorField(record.error, key);
}

/** Maps a gateway HTTP error to a replay error. RouterPlus sends 429 for "no credit", too. */
export function classifyHttpError(err: GatewayHttpError): ReplayError {
  const code = errorField(err.body, "code") ?? errorField(err.body, "type");
  const metadata = errorField(err.body, "metadata");
  const notRetryable =
    typeof metadata === "object" &&
    metadata !== null &&
    (metadata as { retryable?: unknown }).retryable === false;
  const msg = `HTTP ${err.status}`;
  if (err.status === 429) {
    if (code === "insufficient_quota" || notRetryable) {
      return new ReplayError("insufficient_quota", `${msg}: out of credit or quota`, false);
    }
    return new ReplayError("rate_limited", msg, true, parseRetryAfter(err.headers));
  }
  if (err.status >= 500)
    return new ReplayError("server_error", msg, !notRetryable, parseRetryAfter(err.headers));
  if (err.status === 401 || err.status === 403) return new ReplayError("auth", msg, false);
  if (err.status === 404) return new ReplayError("not_found", msg, false);
  return new ReplayError("bad_request", msg, false);
}

function toReplayError(err: unknown, runAborted: boolean, timedOut: boolean): unknown {
  if (runAborted) return new ReplayError("aborted", "Run aborted", false);
  if (timedOut) return new ReplayError("timeout", "Request timed out", true);
  if (err instanceof ReplayError) return err;
  if (err instanceof GatewayHttpError) return classifyHttpError(err);
  if (err instanceof GatewayConnectionError)
    return new ReplayError("connection", err.message, true);
  // Anything else is a bug in our code: let it fail the job loudly.
  return err;
}

type Attempt = Omit<ReplayResult, "retries" | "catalogCostUsd" | "costMismatch">;

async function attemptOnce(
  transport: ChatTransport,
  body: Record<string, unknown>,
  opts: ReplayOptions,
): Promise<Attempt> {
  const now = opts.now ?? (() => performance.now());
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), opts.timeoutMs);
  const signal = AbortSignal.any([opts.signal, timeout.signal]);
  const start = now();
  let ttftMs: number | null = null;
  try {
    const res = await transport(body, signal);
    const { attempts, droppedParams } = parseGatewayHeaders(res.headers);
    const stream = await readStream(res.chunks, () => {
      ttftMs = now() - start;
    });
    if (signal.aborted) throw new Error("aborted after stream end");
    return { ...stream, ttftMs, totalMs: now() - start, attempts, droppedParams };
  } catch (err) {
    throw toReplayError(err, opts.signal.aborted, timeout.signal.aborted);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Replays one case on one model: retries rate limits, 5xx, timeouts and broken
 * streams with exponential backoff and jitter, waiting at least `retry-after`.
 * Throws a `ReplayError` (with `.retries`) when it gives up.
 */
export async function replayOne(
  transport: ChatTransport,
  request: ReplayableRequest,
  model: ReplayModel & Prices,
  opts: ReplayOptions,
): Promise<ReplayResult> {
  const body = buildReplayBody(request, model.id);
  const wait = opts.wait ?? ((ms, signal) => sleep(ms, undefined, { signal }));
  let retries = 0;
  try {
    const attempt = await pRetry(() => attemptOnce(transport, body, opts), {
      retries: opts.retries ?? REPLAY_DEFAULTS.retries,
      minTimeout: opts.minRetryMs ?? REPLAY_DEFAULTS.minRetryMs,
      maxTimeout: opts.maxRetryMs ?? REPLAY_DEFAULTS.maxRetryMs,
      factor: 2,
      randomize: true,
      signal: opts.signal,
      shouldRetry: ({ error }) => error instanceof ReplayError && error.retryable,
      onFailedAttempt: async ({ error, retryDelay, retriesLeft }) => {
        if (!(error instanceof ReplayError) || !error.retryable || retriesLeft === 0) return;
        retries++;
        const extra = (error.retryAfterMs ?? 0) - retryDelay;
        if (extra > 0) await wait(extra, opts.signal);
      },
    });
    const catalogCostUsd = catalogCost(attempt.usage, model);
    return {
      ...attempt,
      retries,
      catalogCostUsd,
      costMismatch: costsDisagree(attempt.costUsd, catalogCostUsd),
    };
  } catch (err) {
    if (opts.signal.aborted && !(err instanceof ReplayError && err.kind === "aborted")) {
      const aborted = new ReplayError("aborted", "Run aborted", false);
      aborted.retries = retries;
      throw aborted;
    }
    if (err instanceof ReplayError) err.retries = retries;
    throw err;
  }
}
