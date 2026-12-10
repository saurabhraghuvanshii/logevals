import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { canonicalJson, recordHash } from "./hash";
import { normalise, normaliseLine } from "./normalise";
import { emptyStats, ingestBatches } from "./pipeline";
import { readJsonlLines } from "./reader";
import { redactOutput, redactRequest, redactText } from "./redact";
import { detectTaskKind, looksLikeLabel, parsesAsJsonObject } from "./taskKind";
import { estimateTokens } from "./tokens";
import { IngestRejection, type NormalisedRecord, type RejectReason } from "./types";

const user = (content: string) => ({ role: "user" as const, content });
const wrapped = (overrides: Record<string, unknown> = {}) => ({
  id: "req_1",
  timestamp: "2026-11-30T10:00:00Z",
  model: "m/incumbent",
  request: { messages: [user("hello")], temperature: 0.2 },
  response: { choices: [{ message: { content: "Hi there, how can I help you today?" } }] },
  usage: { prompt_tokens: 12, completion_tokens: 9 },
  latency_ms: 840,
  ...overrides,
});

function rejection(fn: () => unknown): RejectReason | null {
  try {
    fn();
    return null;
  } catch (err) {
    if (err instanceof IngestRejection) return err.reason;
    throw err;
  }
}

describe("normalise", () => {
  it("parses shape A", () => {
    const r = normalise(wrapped());
    expect(r).toMatchObject({
      externalId: "req_1",
      incumbentModel: "m/incumbent",
      usage: { promptTokens: 12, completionTokens: 9 },
      tokensEstimated: false,
      latencyMs: 840,
      taskKind: "chat",
      request: { temperature: 0.2 },
    });
    expect(r.ts?.toISOString()).toBe("2026-11-30T10:00:00.000Z");
  });

  it("parses shape B with string and message outputs", () => {
    const a = normalise({ model: "m", messages: [user("hi")], output: "billing" });
    expect(a.taskKind).toBe("classification");
    expect(a.externalId).toBeNull();
    const b = normalise({ model: "m", messages: [user("hi")], output: { content: '{"a":1}' } });
    expect(b.taskKind).toBe("extraction");
  });

  it("takes the model from the request when the wrapper has none", () => {
    const { model: _m, ...rest } = wrapped();
    expect(
      normalise({ ...rest, request: { ...rest.request, model: "m/req" } }).incumbentModel,
    ).toBe("m/req");
  });

  it("estimates tokens when usage is missing and flags it", () => {
    const { usage: _u, ...rest } = wrapped();
    const r = normalise(rest);
    expect(r.tokensEstimated).toBe(true);
    expect(r.usage.promptTokens).toBe(estimateTokens("hello"));
  });

  it("accepts epoch seconds and milliseconds", () => {
    expect(normalise(wrapped({ timestamp: 1764496800 })).ts?.toISOString()).toBe(
      "2025-11-30T10:00:00.000Z",
    );
    expect(normalise(wrapped({ timestamp: 1764496800000 })).ts?.toISOString()).toBe(
      "2025-11-30T10:00:00.000Z",
    );
  });

  it.each<[string, unknown, RejectReason]>([
    ["unknown shape", { foo: 1 }, "unknown_shape"],
    ["missing model", { messages: [user("x")], output: "y" }, "missing_model"],
    ["no messages", { model: "m", messages: [], output: "y" }, "no_messages"],
    ["chunk", { object: "chat.completion.chunk", choices: [] }, "streaming_fragment"],
    [
      "delta choices",
      wrapped({ response: { choices: [{ delta: { content: "x" } }] } }),
      "streaming_fragment",
    ],
    [
      "empty output",
      wrapped({ response: { choices: [{ message: { content: " " } }] } }),
      "empty_output",
    ],
    [
      "too many tokens",
      wrapped({ usage: { prompt_tokens: 40_000, completion_tokens: 1 } }),
      "too_many_tokens",
    ],
  ])("rejects %s", (_name, raw, reason) => {
    expect(rejection(() => normalise(raw))).toBe(reason);
  });

  it("rejects invalid JSON lines", () => {
    expect(rejection(() => normaliseLine("{nope"))).toBe("invalid_json");
  });

  it("never puts content in rejection messages", () => {
    try {
      normalise({ model: "m", messages: [user("secret text")], output: " " });
    } catch (err) {
      expect(String(err)).not.toContain("secret");
    }
  });
});

describe("hash", () => {
  it("ignores key order and depends on model, messages and tools", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe('{"a":{"c":3,"d":2},"b":1}');
    const m = [user("x")];
    expect(recordHash("a", m, undefined)).toBe(
      recordHash("a", [{ content: "x", role: "user" }], []),
    );
    expect(recordHash("a", m, undefined)).not.toBe(recordHash("b", m, undefined));
  });
});

describe("taskKind", () => {
  const tools = [{ type: "function" as const, function: { name: "f" } }];
  const call = { id: "1", type: "function" as const, function: { name: "f", arguments: "{}" } };
  it("detects each kind", () => {
    expect(detectTaskKind({ messages: [], tools }, { content: null, toolCalls: [call] })).toBe(
      "tool_call",
    );
    expect(
      detectTaskKind(
        { messages: [], responseFormat: { type: "json_object" } },
        { content: "x y z", toolCalls: [] },
      ),
    ).toBe("extraction");
    expect(
      detectTaskKind({ messages: [] }, { content: '```json\n{"a":1}\n```', toolCalls: [] }),
    ).toBe("extraction");
    expect(detectTaskKind({ messages: [] }, { content: "refund", toolCalls: [] })).toBe(
      "classification",
    );
    expect(
      detectTaskKind(
        { messages: [] },
        { content: "A longer answer that explains things in detail.", toolCalls: [] },
      ),
    ).toBe("chat");
    expect(detectTaskKind({ messages: [] }, { content: null, toolCalls: [call] })).toBe("other");
  });
  it("label and JSON helpers", () => {
    expect(looksLikeLabel("two\nlines")).toBe(false);
    expect(parsesAsJsonObject("42")).toBe(false);
  });
});

describe("redact", () => {
  it("masks emails, phones and long digit runs but not dates or amounts", () => {
    expect(redactText("mail a.b@x.co or call +91 98765 43210")).toBe(
      "mail [EMAIL] or call [PHONE]",
    );
    expect(redactText("account 123456789012")).toBe("account [PHONE]");
    expect(redactText("card 4111111111111111111")).toBe("card [NUMBER]");
    expect(redactText("on 2026-11-30 paid 1,250.00")).toBe("on 2026-11-30 paid 1,250.00");
  });
  it("redacts requests and outputs including text parts and tool arguments", () => {
    const req = redactRequest({
      messages: [{ role: "user", content: [{ type: "text", text: "me@x.io" }] }],
    });
    expect(req.messages[0]?.content).toEqual([{ type: "text", text: "[EMAIL]" }]);
    const out = redactOutput({
      content: "me@x.io",
      toolCalls: [{ function: { name: "f", arguments: '{"e":"me@x.io"}' } }],
    });
    expect(out.content).toBe("[EMAIL]");
    expect(out.toolCalls[0]?.function.arguments).toBe('{"e":"[EMAIL]"}');
  });
});

describe("reader + pipeline", () => {
  it("streams lines, skips blanks, dedupes within the file and counts rejections", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ingest-"));
    const file = join(dir, "x.jsonl");
    const ok = JSON.stringify(wrapped());
    writeFileSync(
      file,
      [
        ok,
        "",
        "{bad",
        ok,
        JSON.stringify(wrapped({ id: "2", request: { messages: [user("other")] } })),
      ].join("\n"),
    );
    const lines = [];
    for await (const l of readJsonlLines(file)) lines.push(l.lineNo);
    expect(lines).toEqual([1, 3, 4, 5]);

    const stats = emptyStats();
    const out: NormalisedRecord[] = [];
    for await (const batch of ingestBatches(
      readJsonlLines(file),
      { maxTokens: 1000, redact: false, batchSize: 1 },
      stats,
    )) {
      out.push(...batch);
    }
    expect(out).toHaveLength(2);
    expect(stats).toEqual({
      linesRead: 4,
      accepted: 0,
      duplicates: 1,
      rejected: { invalid_json: 1 },
    });
  });
});
