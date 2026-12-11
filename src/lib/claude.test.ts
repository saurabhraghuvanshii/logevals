import { APIError, RateLimitError } from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { replayOne } from "@/core/replay/replayOne";
import { ReplayError } from "@/core/replay/types";
import {
  claudeTransport,
  mapClaudeError,
  UnknownClaudeModelError,
  type ClaudeModelInfo,
  type ClaudeStreamFn,
} from "./claude";

const models = new Map<string, ClaudeModelInfo>([
  [
    "claude-test",
    {
      sampling: false,
      forcedToolChoice: false,
      structuredOutputs: true,
      inputPricePerMTok: 4,
      outputPricePerMTok: 20,
    },
  ],
]);

const okEvents = [
  { type: "message_start", message: { usage: { input_tokens: 1000 } } },
  { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
  { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "billing" } },
  { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 100 } },
  { type: "message_stop" },
];

function fakeStream(
  steps: ((params: Record<string, unknown>) => unknown[] | Error)[],
): ClaudeStreamFn & { calls: Record<string, unknown>[] } {
  const calls: Record<string, unknown>[] = [];
  const fn = async (params: Record<string, unknown>) => {
    calls.push(params);
    const step = steps[Math.min(calls.length - 1, steps.length - 1)];
    const result = step ? step(params) : okEvents;
    if (result instanceof Error) throw result;
    return {
      headers: new Headers({ "request-id": "req_1" }),
      events: (async function* () {
        yield* result;
      })(),
    };
  };
  return Object.assign(fn, { calls });
}

const request = {
  messages: [
    { role: "system" as const, content: "Classify." },
    { role: "user" as const, content: "I was charged twice." },
  ],
  temperature: 0.2,
};
const model = {
  id: "claude-test",
  supportsTools: true,
  supportsJsonMode: true,
  inputPricePerMTok: 4,
  outputPricePerMTok: 20,
};
const opts = () => ({ timeoutMs: 5000, signal: new AbortController().signal, minRetryMs: 1 });

const apiError = (status: number, body: object, headers: Record<string, string> = {}) =>
  APIError.generate(status, body, undefined, new Headers(headers));

describe("claude transport", () => {
  it("replays through the replay engine with list-price cost and dropped params", async () => {
    const stream = fakeStream([() => okEvents]);
    const r = await replayOne(claudeTransport(stream, models), request, model, opts());
    expect(r.output).toEqual({ content: "billing", toolCalls: [] });
    expect(r.usage).toEqual({ promptTokens: 1000, completionTokens: 100 });
    expect(r.costUsd).toBeCloseTo((1000 * 4 + 100 * 20) / 1e6, 12);
    expect(r.costMismatch).toBe(false);
    // temperature is rejected by this model: dropped, and the replay says so.
    expect(r.droppedParams).toEqual(["temperature"]);
    expect(stream.calls[0]).not.toHaveProperty("temperature");
    expect(stream.calls[0]).not.toHaveProperty("provider");
    expect(r.attempts).toBeNull();
  });

  it("retries rate limits and overloads, honouring retry-after", async () => {
    const stream = fakeStream([
      () =>
        apiError(
          429,
          { type: "error", error: { type: "rate_limit_error" } },
          { "retry-after": "0" },
        ),
      () => apiError(529, { type: "error", error: { type: "overloaded_error" } }),
      () => okEvents,
    ]);
    const r = await replayOne(claudeTransport(stream, models), request, model, opts());
    expect(r.retries).toBe(2);
    expect(stream.calls).toHaveLength(3);
  });

  it("maps an empty credit balance to insufficient_quota, which is not retried", async () => {
    for (const err of [
      apiError(402, {
        type: "error",
        error: { type: "billing_error", message: "Payment required" },
      }),
      apiError(400, {
        type: "error",
        error: {
          type: "invalid_request_error",
          message: "Your credit balance is too low to access the Claude API.",
        },
      }),
    ]) {
      const stream = fakeStream([() => err]);
      await expect(
        replayOne(claudeTransport(stream, models), request, model, opts()),
      ).rejects.toMatchObject({ kind: "insufficient_quota", retryable: false });
      expect(stream.calls).toHaveLength(1);
    }
  });

  it("classifies other API errors like the gateway's", async () => {
    const cases: [number, string][] = [
      [401, "auth"],
      [404, "not_found"],
      [400, "bad_request"],
    ];
    for (const [status, kind] of cases) {
      const stream = fakeStream([
        () => apiError(status, { type: "error", error: { type: "x", message: "m" } }),
      ]);
      await expect(
        replayOne(claudeTransport(stream, models), request, model, opts()),
      ).rejects.toMatchObject({ kind });
    }
  });

  it("maps errors raised mid-stream", async () => {
    const stream: ClaudeStreamFn = async () => ({
      headers: new Headers(),
      events: (async function* () {
        yield okEvents[0];
        throw new RateLimitError(
          429,
          { type: "error" },
          "slow down",
          new Headers({ "retry-after": "0" }),
        );
      })(),
    });
    let n = 0;
    const flaky: ClaudeStreamFn = async (p, s) =>
      n++ === 0 ? stream(p, s) : fakeStream([() => okEvents])(p, s);
    const r = await replayOne(claudeTransport(flaky, models), request, model, opts());
    expect(r.retries).toBe(1);
  });

  it("fails loudly for a model without API rules", async () => {
    await expect(
      claudeTransport(fakeStream([]), models)(
        { model: "claude-unknown", messages: [] },
        new AbortController().signal,
      ),
    ).rejects.toThrow(UnknownClaudeModelError);
  });

  it("turns an untranslatable request into a non-retryable bad_request", async () => {
    const bad = { messages: [{ role: "assistant" as const, content: "Hi" }] };
    await expect(
      replayOne(claudeTransport(fakeStream([]), models), bad, model, opts()),
    ).rejects.toMatchObject({ kind: "bad_request", retryable: false });
  });

  it("leaves unknown errors alone", () => {
    const err = new TypeError("bug");
    expect(mapClaudeError(err)).toBe(err);
    expect(mapClaudeError(apiError(402, {}))).toBeInstanceOf(ReplayError);
  });
});
