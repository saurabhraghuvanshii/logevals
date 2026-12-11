import { describe, expect, it, vi } from "vitest";
import type { IncumbentOutput, ReplayableRequest, ToolCall } from "../ingest/types";
import {
  checkChat,
  checkClassification,
  checkExtraction,
  checkToolCall,
  decideWithoutJudge,
  isRefusal,
  normaliseLabel,
} from "./hardChecks";
import {
  buildJudgeMessages,
  candidateGoesFirst,
  combineVotes,
  judgePair,
  parseJudgeReply,
  readJudgePrompt,
  type JudgeCall,
  type Vote,
} from "./judge";
import { bootstrapInterval, MIN_SCORED_CASES, nonInferiorityRate, summarizeScores } from "./stats";
import type { ScoreInput, Verdict } from "./types";

const text = (content: string | null): IncumbentOutput => ({ content, toolCalls: [] });
const call = (name: string, args: string, id = "c1"): ToolCall => ({
  id,
  type: "function",
  function: { name, arguments: args },
});
const calls = (...c: ToolCall[]): IncumbentOutput => ({ content: null, toolCalls: c });

const plain: ReplayableRequest = {
  messages: [
    { role: "system", content: "Be helpful." },
    { role: "user", content: "Hello" },
  ],
};

const invoiceSchema = {
  type: "object",
  properties: { vendor: { type: "string" }, total: { type: "number" } },
  required: ["vendor", "total"],
  additionalProperties: false,
};
const extractionRequest: ReplayableRequest = {
  ...plain,
  responseFormat: { type: "json_schema", json_schema: { name: "invoice", schema: invoiceSchema } },
};

const toolRequest: ReplayableRequest = {
  ...plain,
  tools: [
    {
      type: "function",
      function: {
        name: "get_order",
        parameters: {
          type: "object",
          properties: { order_id: { type: "string", pattern: "^OD\\d+$" } },
          required: ["order_id"],
        },
      },
    },
    { type: "function", function: { name: "cancel_order" } },
  ],
};

const input = (
  taskKind: ScoreInput["taskKind"],
  incumbent: IncumbentOutput,
  candidate: IncumbentOutput,
  request = plain,
): ScoreInput => ({ taskKind, request, incumbent, candidate });

const failed = (checks: { name: string; passed: boolean }[]) =>
  checks.filter((c) => !c.passed).map((c) => c.name);

describe("extraction checks", () => {
  const good = text('{"vendor": "Acme", "total": 12.5}');

  it("passes valid JSON with the schema and the incumbent's keys", () => {
    const checks = checkExtraction(
      input("extraction", good, text('{"total": 13, "vendor": "Acme"}'), extractionRequest),
    );
    expect(failed(checks)).toEqual([]);
    expect(checks.map((c) => c.name)).toEqual(["valid_json", "matches_schema", "same_keys"]);
  });

  it("accepts a ```json fence", () => {
    const fenced = text('```json\n{"vendor": "Acme", "total": 12.5}\n```');
    expect(failed(checkExtraction(input("extraction", good, fenced, extractionRequest)))).toEqual(
      [],
    );
  });

  it("fails broken JSON and stops there", () => {
    expect(checkExtraction(input("extraction", good, text('{"vendor": "Acme",')))).toEqual([
      { name: "valid_json", passed: false },
    ]);
    expect(failed(checkExtraction(input("extraction", good, text(null))))).toEqual(["valid_json"]);
  });

  it("fails a schema violation and names the rule, not the value", () => {
    const checks = checkExtraction(
      input("extraction", good, text('{"vendor": "Acme", "total": "12.5"}'), extractionRequest),
    );
    expect(failed(checks)).toEqual(["matches_schema"]);
    expect(checks.find((c) => c.name === "matches_schema")?.detail).toBe("/total must be number");
  });

  it("fails missing or extra top-level keys", () => {
    const checks = checkExtraction(input("extraction", good, text('{"vendor": "A", "date": "x"}')));
    expect(checks.find((c) => c.name === "same_keys")).toEqual({
      name: "same_keys",
      passed: false,
      detail: "missing total; extra date",
    });
  });

  it("skips the schema check when the schema itself is unusable", () => {
    const request = {
      ...plain,
      responseFormat: { type: "json_schema", json_schema: { schema: { type: "nonsense" } } },
    };
    const checks = checkExtraction(input("extraction", good, good, request));
    expect(checks.find((c) => c.name === "matches_schema")).toMatchObject({
      passed: true,
      detail: "schema unusable, not checked",
    });
  });
});

describe("tool call checks", () => {
  const incumbent = calls(call("get_order", '{"order_id": "OD123"}'));

  it("passes the same tool with valid arguments", () => {
    const checks = checkToolCall(
      input("tool_call", incumbent, calls(call("get_order", '{"order_id":"OD999"}')), toolRequest),
    );
    expect(failed(checks)).toEqual([]);
  });

  it("fails when no tool is called", () => {
    expect(
      failed(checkToolCall(input("tool_call", incumbent, text("Let me check."), toolRequest))),
    ).toEqual(["tool_called"]);
  });

  it("fails a different tool name", () => {
    const checks = checkToolCall(
      input("tool_call", incumbent, calls(call("cancel_order", "{}")), toolRequest),
    );
    expect(failed(checks)).toEqual(["tool_name"]);
  });

  it("fails arguments that are not JSON or break the tool's schema", () => {
    expect(
      failed(
        checkToolCall(
          input("tool_call", incumbent, calls(call("get_order", "{oops")), toolRequest),
        ),
      ),
    ).toEqual(["args_json"]);
    const bad = checkToolCall(
      input("tool_call", incumbent, calls(call("get_order", '{"order_id": "X1"}')), toolRequest),
    );
    expect(failed(bad)).toEqual(["args_schema"]);
    expect(bad.at(-1)?.detail).toContain("get_order: /order_id must match pattern");
  });

  it("treats empty arguments as no arguments", () => {
    const inc = calls(call("cancel_order", ""));
    expect(
      failed(checkToolCall(input("tool_call", inc, calls(call("cancel_order", "")), toolRequest))),
    ).toEqual([]);
  });
});

describe("classification and chat checks", () => {
  it("normalises labels before comparing", () => {
    expect(normaliseLabel('  "Billing." ')).toBe("billing");
    expect(normaliseLabel("**Refund**")).toBe("refund");
    expect(
      failed(checkClassification(input("classification", text("billing"), text("Billing")))),
    ).toEqual([]);
    expect(
      failed(checkClassification(input("classification", text("billing"), text("refund")))),
    ).toEqual(["same_label"]);
  });

  it("spots refusals at the start of an answer only", () => {
    expect(isRefusal("I'm sorry, but I can't help with that.")).toBe(true);
    expect(isRefusal("I cannot assist with this request.")).toBe(true);
    expect(isRefusal("Unfortunately, I am unable to provide that.")).toBe(true);
    expect(isRefusal("Sure! You can't go wrong with ghee.")).toBe(false);
    expect(isRefusal("Here is how. Note: I can't help with legal advice.")).toBe(false);
  });

  const answer =
    "Heat the pan first, then add oil, then the onions, and stir often for ten minutes.";

  it("fails an empty answer or a refusal where the incumbent answered", () => {
    expect(failed(checkChat(input("chat", text(answer), text("  "))))).toEqual(["non_empty"]);
    expect(
      failed(checkChat(input("chat", text(answer), text("I'm sorry, I can't help with that.")))),
    ).toEqual(["not_refusal"]);
  });

  it("allows a refusal when the incumbent refused too", () => {
    const refusal = text("I'm sorry, but I can't help with that request today.");
    expect(failed(checkChat(input("chat", refusal, refusal)))).toEqual([]);
  });

  it("fails an answer far longer or shorter than the incumbent's", () => {
    expect(failed(checkChat(input("chat", text(answer), text(answer.repeat(6)))))).toEqual([
      "length_ratio",
    ]);
    expect(failed(checkChat(input("chat", text(answer), text("Heat it."))))).toEqual([
      "length_ratio",
    ]);
    // Short incumbent answers are not ratio-checked.
    expect(failed(checkChat(input("chat", text("Yes."), text(answer))))).toEqual([]);
  });
});

describe("decideWithoutJudge", () => {
  it("calls identical answers equal, for every task kind", () => {
    const outputs: [ScoreInput["taskKind"], IncumbentOutput][] = [
      ["chat", text("Same answer.")],
      ["extraction", text("{broken")],
      ["classification", text("billing")],
      ["tool_call", calls(call("get_order", '{"order_id":"OD1"}'))],
      ["other", text(null)],
    ];
    for (const [kind, output] of outputs) {
      expect(decideWithoutJudge(input(kind, output, output, toolRequest))).toMatchObject({
        verdict: "equal",
        method: "identical",
      });
    }
  });

  it("ignores tool call IDs and argument key order when comparing", () => {
    const a = calls(call("get_order", '{"order_id":"OD1","x":1}', "a"));
    const b = calls(call("get_order", '{"x": 1, "order_id": "OD1"}', "b"));
    expect(decideWithoutJudge(input("tool_call", a, b, toolRequest)).method).toBe("identical");
  });

  it("makes broken JSON on an extraction case worse with no judge", () => {
    expect(decideWithoutJudge(input("extraction", text('{"a": 1}'), text('{"a": ')))).toMatchObject(
      { verdict: "worse", method: "hard_check" },
    );
  });

  it("settles labels and identical JSON without the judge", () => {
    expect(
      decideWithoutJudge(input("classification", text("billing"), text("Billing."))),
    ).toMatchObject({ verdict: "equal", method: "label_match" });
    expect(
      decideWithoutJudge(input("extraction", text('{"a": 1, "b": 2}'), text('{"b":2,"a":1}'))),
    ).toMatchObject({ verdict: "equal", method: "exact_match" });
  });

  it("leaves passing answers that differ to the judge", () => {
    expect(
      decideWithoutJudge(input("extraction", text('{"a": 1}'), text('{"a": 2}'))),
    ).toMatchObject({ verdict: null, method: null });
    expect(
      decideWithoutJudge(
        input("chat", text("Cook it for ten minutes."), text("About ten minutes on low heat.")),
      ).verdict,
    ).toBeNull();
  });
});

describe("judge", () => {
  it("parses replies leniently but validates them", () => {
    expect(parseJudgeReply('{"winner": "A", "reason": "ok"}')).toEqual({
      winner: "A",
      reason: "ok",
    });
    expect(parseJudgeReply('```json\n{"winner": "tie"}\n```')).toEqual({
      winner: "tie",
      reason: "",
    });
    expect(parseJudgeReply('{"winner": "b", "reason": "x"}')?.winner).toBe("B");
    expect(parseJudgeReply('{"winner": "C"}')).toBeNull();
    expect(parseJudgeReply("A is better")).toBeNull();
  });

  it("maps votes to verdicts and calls disagreement equal", () => {
    const v = (candidateIs: "A" | "B", winner: Vote["winner"]): Vote => ({
      candidateIs,
      winner,
      reason: "",
    });
    expect(combineVotes(v("A", "A"), v("B", "B"))).toBe("better");
    expect(combineVotes(v("A", "B"), v("B", "A"))).toBe("worse");
    expect(combineVotes(v("A", "tie"), v("B", "tie"))).toBe("equal");
    // A judge that always says "A" disagrees with itself once the order is swapped.
    expect(combineVotes(v("A", "A"), v("B", "A"))).toBe("equal");
    expect(combineVotes(v("A", "A"), v("B", "tie"))).toBe("equal");
  });

  it("puts the candidate first in about half of the cases", () => {
    const firsts = Array.from({ length: 400 }, (_, i) => candidateGoesFirst(`run|${i}`));
    const share = firsts.filter(Boolean).length / firsts.length;
    expect(share).toBeGreaterThan(0.4);
    expect(share).toBeLessThan(0.6);
    expect(candidateGoesFirst("run|7")).toBe(candidateGoesFirst("run|7"));
  });

  it("builds a prompt that reads back to the same request and answers", () => {
    const a = calls(call("get_order", '{"order_id":"OD1"}'));
    const b = text("Line one\nLine two");
    const messages = buildJudgeMessages(toolRequest, a, b);
    expect(messages[0]?.role).toBe("system");
    expect(messages[1]?.content).toContain("Tools the model could call: get_order, cancel_order");
    const back = readJudgePrompt(messages[1]?.content ?? "");
    expect(back?.messages).toEqual([
      { role: "system", content: "Be helpful." },
      { role: "user", content: "Hello" },
    ]);
    expect(back?.a.toolCalls[0]?.function).toEqual({
      name: "get_order",
      arguments: '{"order_id":"OD1"}',
    });
    expect(back?.b).toEqual(b);
  });

  it("keeps the system prompt and the latest messages when a conversation is long", () => {
    const long: ReplayableRequest = {
      messages: [
        { role: "system", content: "SYSTEM" },
        ...Array.from({ length: 30 }, (_, i) => ({
          role: "user" as const,
          content: `${i}`.repeat(1000),
        })),
      ],
    };
    const content = buildJudgeMessages(long, text("a"), text("b"))[1]?.content ?? "";
    expect(content).toContain("SYSTEM");
    expect(content).toContain("earlier messages omitted");
    expect(content).toContain("29".repeat(500));
    expect(content.length).toBeLessThan(15_000);
  });

  const request = plain;
  const good = text("good answer");
  const bad = text("bad answer");

  /** A judge that prefers "good", and on a tie favours whatever is shown as A. */
  const biasedJudge = (): JudgeCall & { calls: number } => {
    const fn = async (messages: { content: string }[]) => {
      fn.calls++;
      const parts = readJudgePrompt(messages[1]?.content ?? "");
      const qa = parts?.a.content === "good answer" ? 1 : 0;
      const qb = parts?.b.content === "good answer" ? 1 : 0;
      const winner = qa > qb ? "A" : qb > qa ? "B" : "A";
      return {
        text: JSON.stringify({ winner, reason: "r" }),
        costUsd: 0.001,
        catalogCostUsd: 0.001,
      };
    };
    fn.calls = 0;
    return fn;
  };

  it("judges both orders and maps the result to the candidate", async () => {
    const signal = new AbortController().signal;
    const judge = biasedJudge();
    const win = await judgePair(judge, {
      request,
      incumbent: bad,
      candidate: good,
      seed: "s",
      signal,
    });
    expect(win).toMatchObject({ verdict: "better", calls: 2, invalidOutput: false });
    expect(win.costUsd).toBeCloseTo(0.002, 10);
    expect(win.votes.map((v) => v.candidateIs).sort()).toEqual(["A", "B"]);
    const lose = await judgePair(judge, {
      request,
      incumbent: good,
      candidate: bad,
      seed: "s",
      signal,
    });
    expect(lose.verdict).toBe("worse");
    // Position bias on a tie: one order says A, the swapped one says A too -> disagree -> equal.
    const tie = await judgePair(judge, {
      request,
      incumbent: good,
      candidate: good,
      seed: "s",
      signal,
    });
    expect(tie.verdict).toBe("equal");
  });

  it("gives the same aggregate whichever model is shown as A first", async () => {
    const signal = new AbortController().signal;
    const pairs = Array.from({ length: 40 }, (_, i) => ({
      incumbent: i % 3 === 0 ? bad : good,
      candidate: i % 4 === 0 ? bad : good,
    }));
    const rate = async (prefix: string) => {
      const verdicts = await Promise.all(
        pairs.map((p, i) =>
          judgePair(biasedJudge(), { request, ...p, seed: `${prefix}${i}`, signal }),
        ),
      );
      return nonInferiorityRate(verdicts.map((v) => v.verdict ?? "worse"));
    };
    const seeds = ["x", "y", "z"];
    const rates = await Promise.all(seeds.map(rate));
    expect(new Set(rates).size).toBe(1);
  });

  it("retries once on invalid output, then gives up without a verdict", async () => {
    const signal = new AbortController().signal;
    const flaky = vi
      .fn<JudgeCall>()
      .mockResolvedValueOnce({ text: "I think A", costUsd: 0.001, catalogCostUsd: null })
      .mockResolvedValue({
        text: '{"winner": "tie", "reason": "same"}',
        costUsd: 0.001,
        catalogCostUsd: null,
      });
    const ok = await judgePair(flaky, {
      request,
      incumbent: good,
      candidate: bad,
      seed: "s",
      signal,
    });
    expect(ok).toMatchObject({ verdict: "equal", calls: 3, catalogCostUsd: null });
    const retryMessages = flaky.mock.calls.find((c) => c[0].length === 4)?.[0];
    expect(retryMessages?.[2]).toEqual({ role: "assistant", content: "I think A" });

    const broken: JudgeCall = async () => ({ text: "nope", costUsd: null, catalogCostUsd: null });
    const res = await judgePair(broken, {
      request,
      incumbent: good,
      candidate: bad,
      seed: "s",
      signal,
    });
    expect(res).toMatchObject({ verdict: null, invalidOutput: true, calls: 4, costUsd: null });
  });
});

describe("stats", () => {
  it("computes the non-inferiority rate", () => {
    expect(nonInferiorityRate(["better", "equal", "worse", "equal"])).toBe(0.75);
    expect(nonInferiorityRate([])).toBeNull();
  });

  it("bootstraps a seeded interval around the rate", () => {
    const outcomes = Array.from({ length: 50 }, (_, i) => i % 10 !== 0); // 90%
    const ci = bootstrapInterval(outcomes, { seed: 1 });
    expect(ci).toEqual(bootstrapInterval(outcomes, { seed: 1 }));
    expect(bootstrapInterval([...outcomes].reverse(), { seed: 1 })).toEqual(ci);
    const [lo, hi] = ci ?? [0, 0];
    expect(lo).toBeLessThan(0.9);
    expect(hi).toBeGreaterThan(0.9);
    expect(lo).toBeGreaterThan(0.75);
    expect(hi).toBeLessThanOrEqual(1);
    expect(bootstrapInterval(Array(30).fill(true))).toEqual([1, 1]);
    expect(bootstrapInterval([])).toBeNull();
  });

  it("narrows with more cases", () => {
    const width = (n: number) => {
      const [lo, hi] = bootstrapInterval(
        Array.from({ length: n }, (_, i) => i % 5 !== 0),
        { seed: 3 },
      ) ?? [0, 0];
      return hi - lo;
    };
    expect(width(200)).toBeLessThan(width(20));
  });

  it("summarises per (cluster, model) with strata, overrides and failed checks", () => {
    const make = (clusterId: string, modelId: string, verdicts: Verdict[]) =>
      verdicts.map((verdict, i) => ({
        clusterId,
        modelId,
        stratum: (["typical", "diverse", "hard"] as const)[i % 3] ?? "typical",
        verdict,
        overridden: i === 0,
        failedChecks: verdict === "worse" ? ["valid_json"] : [],
      }));
    const groups = summarizeScores([
      ...make("c1", "m1", Array<Verdict>(MIN_SCORED_CASES).fill("equal").fill("worse", 0, 2)),
      ...make("c1", "m2", ["better", "worse"]),
    ]);
    expect(groups.map((g) => [g.clusterId, g.modelId])).toEqual([
      ["c1", "m1"],
      ["c1", "m2"],
    ]);
    const [m1, m2] = groups;
    expect(m1).toMatchObject({
      scored: 20,
      equal: 18,
      worse: 2,
      rate: 0.9,
      insufficientData: false,
      overridden: 1,
      failedChecks: { valid_json: 2 },
    });
    expect(m1?.interval).not.toBeNull();
    expect(m1?.byStratum.typical.scored).toBe(7);
    expect(m2).toMatchObject({ scored: 2, rate: 0.5, insufficientData: true });
  });
});
