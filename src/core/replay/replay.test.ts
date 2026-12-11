import { describe, expect, it } from "vitest";
import type { ReplayableRequest } from "@/core/ingest/types";
import { catalogCost, costsDisagree } from "./cost";
import { estimateRunCost } from "./estimate";
import { parseGatewayHeaders, parseRetryAfter } from "./headers";
import { classifyHttpError, replayOne } from "./replayOne";
import { buildReplayBody, skipReason } from "./request";
import { percentile, summarizeReplays, type ReplayRow } from "./summary";
import { GatewayConnectionError, GatewayHttpError, ReplayError, type ChatTransport } from "./types";

const request: ReplayableRequest = {
  messages: [
    { role: "system", content: "Classify." },
    { role: "user", content: "my card was charged twice" },
  ],
  temperature: 0,
};
const model = {
  id: "m/small",
  supportsTools: true,
  supportsJsonMode: true,
  inputPricePerMTok: 1,
  outputPricePerMTok: 2,
};

type Step = { chunks: unknown[]; headers?: Record<string, string> } | Error | "hang";

const textChunks = (
  text: string,
  usage: object | null = { prompt_tokens: 100, completion_tokens: 10, cost: 0.00012 },
) => [
  { choices: [{ index: 0, delta: { role: "assistant" } }] },
  { choices: [{ index: 0, delta: { content: text.slice(0, 3) } }] },
  { choices: [{ index: 0, delta: { content: text.slice(3) } }] },
  { choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
  ...(usage ? [{ choices: [], usage }] : []),
];

/** A transport that plays `steps` in order, one per call, and records request bodies. */
function scripted(...steps: Step[]): ChatTransport & { bodies: Record<string, unknown>[] } {
  const bodies: Record<string, unknown>[] = [];
  const fn = async (body: Record<string, unknown>, signal: AbortSignal) => {
    bodies.push(body);
    const step = steps[bodies.length - 1];
    if (!step) throw new Error("no more steps");
    if (step instanceof Error) throw step;
    if (step === "hang") {
      return new Promise<never>((_, reject) =>
        signal.addEventListener("abort", () => reject(new Error("aborted"))),
      );
    }
    return {
      headers: new Headers(step.headers ?? {}),
      chunks: (async function* () {
        yield* step.chunks;
      })(),
    };
  };
  return Object.assign(fn, { bodies });
}

const http = (status: number, headers: Record<string, string> = {}, body: unknown = {}) =>
  new GatewayHttpError(status, new Headers(headers), body, `HTTP ${status}`);

const waits: number[] = [];
const opts = (extra: object = {}) => ({
  timeoutMs: 1000,
  signal: new AbortController().signal,
  minRetryMs: 1,
  maxRetryMs: 2,
  wait: async (ms: number) => void waits.push(ms),
  ...extra,
});

describe("replayOne", () => {
  it("streams one answer with usage, cost, headers and timing", async () => {
    let t = 0;
    const transport = scripted({
      chunks: textChunks("billing"),
      headers: { "x-tm-attempts": "2", "x-tm-dropped-params": "seed, logprobs" },
    });
    const r = await replayOne(transport, request, model, opts({ now: () => (t += 10) }));
    expect(r.output).toEqual({ content: "billing", toolCalls: [] });
    expect(r).toMatchObject({
      finishReason: "stop",
      usage: { promptTokens: 100, completionTokens: 10 },
      costUsd: 0.00012,
      catalogCostUsd: 0.00012,
      costMismatch: false,
      attempts: 2,
      retries: 0,
      droppedParams: ["seed", "logprobs"],
    });
    expect(r.ttftMs).toBeGreaterThan(0);
    expect(r.totalMs).toBeGreaterThan(r.ttftMs ?? 0);
    expect(transport.bodies[0]).toMatchObject({
      model: "m/small",
      messages: request.messages,
      temperature: 0,
      stream: true,
      provider: { require_parameters: true },
    });
  });

  it("joins tool calls split across chunks", async () => {
    const chunks = [
      {
        choices: [
          {
            index: 0,
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: "c1",
                  type: "function",
                  function: { name: "track", arguments: '{"id":' },
                },
              ],
            },
          },
        ],
      },
      {
        choices: [
          { index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: "12}" } }] } },
        ],
      },
      { choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] },
    ];
    const r = await replayOne(scripted({ chunks }), request, model, opts());
    expect(r.output).toEqual({
      content: null,
      toolCalls: [
        { id: "c1", type: "function", function: { name: "track", arguments: '{"id":12}' } },
      ],
    });
    expect(r.usage).toBeNull();
    expect(r.costUsd).toBeNull();
    expect(r.catalogCostUsd).toBeNull();
  });

  it("retries a 429 and waits at least retry-after", async () => {
    waits.length = 0;
    const transport = scripted(http(429, { "retry-after": "2" }), {
      chunks: textChunks("billing"),
    });
    const r = await replayOne(transport, request, model, opts());
    expect(r.retries).toBe(1);
    expect(transport.bodies).toHaveLength(2);
    expect(waits.some((ms) => ms >= 1990)).toBe(true);
  });

  it("does not retry when the gateway is out of credit", async () => {
    const noCredit = http(
      429,
      {},
      {
        message: "Insufficient credit",
        code: "insufficient_quota",
        metadata: { retryable: false },
      },
    );
    const transport = scripted(noCredit, { chunks: textChunks("x") });
    await expect(replayOne(transport, request, model, opts())).rejects.toMatchObject({
      kind: "insufficient_quota",
      retries: 0,
    });
    expect(transport.bodies).toHaveLength(1);
  });

  it("gives up on repeated 5xx with the retry count", async () => {
    const transport = scripted(http(503), http(502), http(500));
    await expect(replayOne(transport, request, model, opts({ retries: 2 }))).rejects.toMatchObject({
      kind: "server_error",
      retries: 2,
    });
  });

  it("times out a hung request and retries it", async () => {
    const transport = scripted("hang", { chunks: textChunks("billing") });
    const r = await replayOne(transport, request, model, opts({ timeoutMs: 20 }));
    expect(r.retries).toBe(1);
    await expect(
      replayOne(scripted("hang"), request, model, opts({ timeoutMs: 20, retries: 0 })),
    ).rejects.toMatchObject({
      kind: "timeout",
    });
  });

  it("treats a stream that ends without finish_reason as incomplete and retries", async () => {
    const early = { chunks: textChunks("billing").slice(0, 2) };
    const r = await replayOne(
      scripted(early, { chunks: textChunks("billing") }),
      request,
      model,
      opts(),
    );
    expect(r.retries).toBe(1);
    await expect(
      replayOne(scripted(early), request, model, opts({ retries: 0 })),
    ).rejects.toMatchObject({
      kind: "stream_incomplete",
    });
  });

  it("stops at once when the run is aborted", async () => {
    const run = new AbortController();
    const transport = scripted("hang");
    const pending = replayOne(
      transport,
      request,
      model,
      opts({ signal: run.signal, timeoutMs: 10_000 }),
    );
    run.abort();
    await expect(pending).rejects.toMatchObject({ kind: "aborted" });
  });

  it("retries connection errors and fails loudly on bugs", async () => {
    const r = await replayOne(
      scripted(new GatewayConnectionError("refused"), { chunks: textChunks("ok") }),
      request,
      model,
      opts(),
    );
    expect(r.retries).toBe(1);
    await expect(
      replayOne(scripted(new TypeError("oops")), request, model, opts()),
    ).rejects.toThrow(TypeError);
  });

  it("flags a gateway cost more than 5% away from the catalog cost", async () => {
    const chunks = textChunks("billing", {
      prompt_tokens: 100,
      completion_tokens: 10,
      cost: 0.0002,
    });
    const r = await replayOne(scripted({ chunks }), request, model, opts());
    expect(r.costMismatch).toBe(true);
    const unpriced = { ...model, inputPricePerMTok: null };
    const r2 = await replayOne(scripted({ chunks: textChunks("b") }), request, unpriced, opts());
    expect(r2.catalogCostUsd).toBeNull();
    expect(r2.costMismatch).toBe(false);
  });
});

describe("replay helpers", () => {
  it("classifies gateway errors", () => {
    expect(classifyHttpError(http(429)).kind).toBe("rate_limited");
    expect(classifyHttpError(http(401)).kind).toBe("auth");
    expect(classifyHttpError(http(404)).kind).toBe("not_found");
    expect(classifyHttpError(http(400)).retryable).toBe(false);
    expect(
      classifyHttpError(http(503, {}, { error: { metadata: { retryable: false } } })).retryable,
    ).toBe(false);
  });

  it("parses RouterPlus headers and retry-after", () => {
    expect(parseGatewayHeaders(new Headers())).toEqual({ attempts: null, droppedParams: [] });
    expect(parseGatewayHeaders(new Headers({ "x-tm-attempts": "x" })).attempts).toBeNull();
    expect(parseRetryAfter(new Headers({ "retry-after": "1.5" }))).toBe(1500);
    expect(
      parseRetryAfter(
        new Headers({ "retry-after": "Thu, 01 Jan 2026 00:00:10 GMT" }),
        Date.UTC(2026, 0, 1),
      ),
    ).toBe(10_000);
    expect(parseRetryAfter(null)).toBeNull();
  });

  it("changes only the model and keeps the logged parameters", () => {
    const withTools: ReplayableRequest = {
      ...request,
      tools: [{ type: "function", function: { name: "t" } }],
      toolChoice: "auto",
      responseFormat: { type: "json_object" },
    };
    expect(buildReplayBody(withTools, "x")).toEqual({
      model: "x",
      messages: withTools.messages,
      tools: withTools.tools,
      tool_choice: "auto",
      response_format: { type: "json_object" },
      temperature: 0,
      stream: true,
      stream_options: { include_usage: true },
      provider: { require_parameters: true },
    });
  });

  it("skips cases a model cannot run as logged", () => {
    const tools = { ...request, tools: [{ type: "function" as const, function: { name: "t" } }] };
    const json = { ...request, responseFormat: { type: "json_schema" } };
    expect(skipReason(tools, { ...model, supportsTools: false })).toBe("no_tool_support");
    expect(skipReason(json, { ...model, supportsJsonMode: false })).toBe("no_json_mode");
    expect(skipReason(request, { ...model, supportsTools: false })).toBeNull();
  });

  it("computes catalog cost and disagreement", () => {
    expect(catalogCost({ promptTokens: 1_000_000, completionTokens: 500_000 }, model)).toBe(2);
    expect(catalogCost(null, model)).toBeNull();
    expect(costsDisagree(1.04, 1)).toBe(false);
    expect(costsDisagree(1.06, 1)).toBe(true);
    expect(costsDisagree(null, 1)).toBe(false);
  });

  it("estimates a run, leaving out skips and listing unpriced models", () => {
    const cases = [
      { request, promptTokens: 1000, completionTokens: 100 },
      {
        request: { ...request, tools: [{ type: "function" as const, function: { name: "t" } }] },
        promptTokens: 1000,
        completionTokens: 100,
      },
    ];
    const est = estimateRunCost(cases, [
      { ...model, supportsTools: false },
      { ...model, id: "free?", outputPricePerMTok: null },
    ]);
    expect(est.perModel).toEqual([
      { modelId: "m/small", calls: 1, usd: 0.0012 },
      { modelId: "free?", calls: 2, usd: null },
    ]);
    expect(est.totalUsd).toBeCloseTo(0.0012);
    expect(est.unpricedModels).toEqual(["free?"]);
  });

  it("summarises replays per model", () => {
    const base: ReplayRow = {
      modelId: "a",
      status: "ok",
      ttftMs: 100,
      totalMs: 300,
      costUsd: 0.01,
      catalogCostUsd: 0.01,
      costMismatch: false,
      retries: 0,
      attempts: 1,
      droppedParams: [],
      errorKind: null,
      skipReason: null,
    };
    const rows: ReplayRow[] = [
      base,
      { ...base, ttftMs: 300, attempts: 2, droppedParams: ["seed"], retries: 2 },
      {
        ...base,
        status: "error",
        errorKind: "timeout",
        ttftMs: null,
        totalMs: null,
        costUsd: null,
      },
      { ...base, status: "skipped", skipReason: "no_tool_support" },
      { ...base, modelId: "b", costUsd: null },
    ];
    const [a, b] = summarizeReplays(rows, ["a", "b"]);
    expect(a).toMatchObject({
      ok: 2,
      error: 1,
      skipped: 1,
      errorsByKind: { timeout: 1 },
      skipsByReason: { no_tool_support: 1 },
      costUsd: 0.02,
      notComparable: 1,
      failovers: 1,
      retries: 2,
      ttftMs: { p50: 100, p95: 300 },
    });
    expect(b?.costUsd).toBeNull();
    expect(percentile([], 50)).toBeNull();
    expect(percentile([5, 1, 3, null], 50)).toBe(3);
  });
});

it("ReplayError carries its kind", () => {
  expect(new ReplayError("timeout", "t", true).kind).toBe("timeout");
});
