import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { normaliseLine } from "@/core/ingest/normalise";
import { modelCatalogSchema } from "@/core/models/catalog";
import { buildJudgeMessages, judgePair, parseJudgeReply, type JudgeCall } from "@/core/score/judge";
import { mockAnswer, mockPrices, planMockResponse, unit } from "./gateway";
import { answerQuality, mockJudgeReply } from "./judge";
import { detectSyntheticTask, oracleAnswer } from "./oracle";
import { sanityPairs } from "../../../fixtures/judge-sanity";

const records = readFileSync("fixtures/logs/four-groups.jsonl", "utf8")
  .trim()
  .split("\n")
  .map((l) => normaliseLine(l));
const prices = mockPrices(
  modelCatalogSchema.parse(JSON.parse(readFileSync("fixtures/mock-catalog.json", "utf8"))),
);

/** The mock judge behind the in-process mock gateway, as a JudgeCall. */
const mockJudge: JudgeCall = async (messages) => {
  const plan = planMockResponse({ model: "mock/judge", messages }, prices, {
    firstTry: false,
    latencyScale: 0,
  });
  if (plan.kind !== "ok") throw new Error(`mock judge failed: ${plan.status}`);
  return {
    text: plan.output.content ?? "",
    costUsd: plan.usage.cost ?? null,
    catalogCostUsd: null,
  };
};

describe("mock judge", () => {
  it("scores the oracle's answer 1 for every synthetic task", () => {
    for (const r of records) {
      const good = oracleAnswer(r.request.messages);
      if (good) expect(answerQuality(r.request.messages, good)).toBe(1);
    }
  });

  it("returns valid judge JSON, sometimes fenced, and prefers the right answer", () => {
    const r = records.find((x) => detectSyntheticTask(x.request.messages) === "invoice");
    if (!r) throw new Error("fixture has no invoice case");
    const good = oracleAnswer(r.request.messages);
    if (!good) throw new Error("no oracle answer");
    const wrong = { content: '{"vendor": "x"}', toolCalls: [] };
    const reply = mockJudgeReply(buildJudgeMessages(r.request, wrong, good), unit);
    expect(parseJudgeReply(reply)).toMatchObject({ winner: "B" });
  });

  it("judges each mock model's replay about as often right as its quality says", async () => {
    const signal = new AbortController().signal;
    const verdicts = { "mock/fast-small": [] as string[], "mock/frontier-large": [] as string[] };
    for (const r of records) {
      for (const model of Object.keys(verdicts) as (keyof typeof verdicts)[]) {
        const candidate = mockAnswer(model, {
          model,
          messages: r.request.messages,
          ...(r.request.tools ? { tools: r.request.tools } : {}),
        });
        const res = await judgePair(mockJudge, {
          request: r.request,
          incumbent: r.incumbentOutput,
          candidate,
          seed: `${model}|${r.hash}`,
          signal,
        });
        expect(res.verdict).not.toBeNull();
        verdicts[model].push(res.verdict ?? "");
      }
    }
    const rate = (v: string[]) => v.filter((x) => x !== "worse").length / v.length;
    expect(rate(verdicts["mock/frontier-large"])).toBeGreaterThan(0.95);
    expect(rate(verdicts["mock/fast-small"])).toBeLessThan(rate(verdicts["mock/frontier-large"]));
  });

  it("has a position bias on some ties, which the order swap cancels", () => {
    const r = records.find((x) => detectSyntheticTask(x.request.messages) === "cooking");
    if (!r) throw new Error("fixture has no cooking case");
    const same = { content: "Use low heat and patience.", toolCalls: [] };
    const winners = Array.from({ length: 200 }, (_, i) => {
      const other = { content: `Use low heat and patience. (${i})`, toolCalls: [] };
      return parseJudgeReply(mockJudgeReply(buildJudgeMessages(r.request, same, other), unit))
        ?.winner;
    });
    const share = winners.filter((w) => w === "A").length / winners.length;
    expect(share).toBeGreaterThan(0.05);
    expect(share).toBeLessThan(0.3);
    expect(winners).not.toContain("B");
  });

  it("agrees with every hand label in the judge sanity fixture", async () => {
    const signal = new AbortController().signal;
    expect(sanityPairs).toHaveLength(20);
    expect(new Set(sanityPairs.map((p) => p.kind))).toEqual(new Set(["win_a", "win_b", "tie"]));
    const want = { A: "worse", B: "better", tie: "equal" } as const;
    for (const p of sanityPairs) {
      const res = await judgePair(mockJudge, {
        request: p.request,
        incumbent: p.a,
        candidate: p.b,
        seed: p.id,
        signal,
      });
      expect([p.id, res.verdict]).toEqual([p.id, want[p.expected]]);
    }
  });
});
