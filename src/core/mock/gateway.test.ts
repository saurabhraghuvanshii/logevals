import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseLabel } from "@/core/cluster/label";
import { normaliseLine } from "@/core/ingest/normalise";
import { modelCatalogSchema } from "@/core/models/catalog";
import { mockAnswer, mockPrices, planMockResponse } from "./gateway";
import { detectSyntheticTask, oracleAnswer } from "./oracle";

const catalog = modelCatalogSchema.parse(
  JSON.parse(readFileSync("fixtures/mock-catalog.json", "utf8")),
);
const prices = mockPrices(catalog);
const records = readFileSync("fixtures/logs/four-groups.jsonl", "utf8")
  .trim()
  .split("\n")
  .map((l) => normaliseLine(l));
const byTask = (task: string) =>
  records.filter((r) => detectSyntheticTask(r.request.messages) === task);
const body = (model: string, r = records[0], extra: object = {}) => ({
  model,
  messages: r?.request.messages,
  ...(r?.request.tools ? { tools: r.request.tools } : {}),
  ...extra,
});
const plan = (raw: unknown, firstTry = false) =>
  planMockResponse(raw, prices, { firstTry, latencyScale: 1 });

describe("mock gateway", () => {
  it("only serves mock models from the mock catalog, which are all labelled mock", () => {
    expect(catalog.source).toMatch(/^mock/);
    expect(catalog.models.every((m) => m.id.startsWith("mock/"))).toBe(true);
    expect(plan(body("openai/gpt-x"))).toMatchObject({ kind: "error", status: 404 });
    expect(plan({ model: "mock/fast-small" })).toMatchObject({ kind: "error", status: 400 });
  });

  it("is deterministic and returns usage.cost and RouterPlus headers", () => {
    const a = plan(body("mock/fast-small"));
    expect(plan(body("mock/fast-small"))).toEqual(a);
    if (a.kind !== "ok") throw new Error("expected ok");
    const p = prices.get("mock/fast-small");
    expect(a.usage.cost).toBeCloseTo(
      (a.usage.prompt_tokens * (p?.input ?? 0) + a.usage.completion_tokens * (p?.output ?? 0)) /
        1e6,
      12,
    );
    expect(a.headers["x-tm-attempts"]).toMatch(/^[12]$/);
    expect(a.totalMs).toBeGreaterThanOrEqual(a.ttftMs);
  });

  it("omits usage.cost for a model without a published price", () => {
    const p = plan(body("mock/unpriced-beta"));
    expect(p.kind === "ok" && "cost" in p.usage).toBe(false);
  });

  it("fails tool requests on a model without tools when parameters are required, else drops them", () => {
    const order = byTask("orders")[0];
    expect(
      plan(body("mock/tiny-notools", order, { provider: { require_parameters: true } })),
    ).toMatchObject({
      kind: "error",
      status: 400,
    });
    const dropped = plan(body("mock/tiny-notools", order, { logprobs: true }));
    expect(dropped.kind === "ok" && dropped.headers["x-tm-dropped-params"]).toBe("logprobs,tools");
  });

  it("fails about 3% of first tries with a 503 that succeeds on retry", () => {
    const first = records.map((r) => plan(body("mock/balanced-medium", r), true));
    const failed = first.filter((p) => p.kind === "error" && p.status === 503).length;
    expect(failed).toBeGreaterThan(0);
    expect(failed).toBeLessThan(records.length * 0.1);
    expect(records.every((r) => plan(body("mock/balanced-medium", r)).kind === "ok")).toBe(true);
  });

  it("answers worse on harder tasks for smaller models", () => {
    const correct = (model: string, task: string) => {
      const cases = byTask(task);
      const right = cases.filter((r) => {
        const answer = mockAnswer(model, { model, messages: r.request.messages });
        return JSON.stringify(answer) === JSON.stringify(oracleAnswer(r.request.messages));
      });
      return right.length / cases.length;
    };
    expect(correct("mock/frontier-large", "orders")).toBeGreaterThan(0.9);
    expect(correct("mock/fast-small", "orders")).toBeLessThan(
      correct("mock/frontier-large", "orders"),
    );
    expect(correct("mock/fast-small", "triage")).toBeGreaterThan(0.85);
  });

  it("names clusters as the mock labeller", () => {
    const quoted = byTask("invoice")[0]?.request.messages[0];
    const content = `Example 1\nSystem: ${typeof quoted?.content === "string" ? quoted.content : ""}`;
    const answer = mockAnswer("mock/labeler", {
      model: "mock/labeler",
      messages: [{ role: "user", content }],
    });
    expect(parseLabel(answer.content ?? "")).toEqual({
      label: "Invoice data extraction",
      description: expect.any(String),
    });
  });
});
