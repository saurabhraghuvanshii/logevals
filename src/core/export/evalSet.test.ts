import { describe, expect, it } from "vitest";
import {
  evalSetLineSchema,
  parseEvalSetJsonl,
  toEvalSetLine,
  toJsonl,
  type EvalCaseExport,
} from "./evalSet";

const base: EvalCaseExport = {
  caseId: "c1",
  recordId: 7,
  externalId: "req_1",
  clusterId: "k1",
  clusterLabel: "Order support",
  taskKind: "tool_call",
  stratum: "hard",
  pinned: false,
  incumbentModel: "fixture/incumbent-model",
  request: {
    messages: [
      { role: "system", content: "You help with orders." },
      { role: "user", content: "Where is order 12?" },
    ],
    tools: [{ type: "function", function: { name: "track", parameters: { type: "object" } } }],
    toolChoice: "auto",
    temperature: 0,
  },
  output: {
    content: null,
    toolCalls: [
      { id: "t1", type: "function", function: { name: "track", arguments: '{"id":12}' } },
    ],
  },
};

describe("eval set export", () => {
  it("writes Braintrust record fields with an OpenAI request and assistant message", () => {
    const line = toEvalSetLine(base);
    expect(Object.keys(line)).toEqual(["id", "input", "expected", "metadata", "tags"]);
    expect(line.input).toEqual({
      messages: base.request.messages,
      tools: base.request.tools,
      tool_choice: "auto",
      temperature: 0,
    });
    expect(line.expected).toEqual({
      role: "assistant",
      content: null,
      tool_calls: base.output.toolCalls,
    });
    expect(line.metadata).toMatchObject({
      record_id: 7,
      cluster_label: "Order support",
      stratum: "hard",
    });
    expect(line.tags).toEqual(["hard", "tool_call"]);
  });

  it("round-trips through JSONL and its Zod schema", () => {
    const chat: EvalCaseExport = {
      ...base,
      caseId: "c2",
      externalId: null,
      taskKind: "chat",
      stratum: "typical",
      request: { messages: [{ role: "user", content: "hi" }] },
      output: { content: "hello", toolCalls: [] },
    };
    const lines = [toEvalSetLine(base), toEvalSetLine(chat)];
    const text = toJsonl(lines);
    expect(text.endsWith("\n")).toBe(true);
    expect(parseEvalSetJsonl(text)).toEqual(lines);
    expect(lines[1]?.expected).toEqual({ role: "assistant", content: "hello" });
  });

  it("names the first bad line", () => {
    const good = JSON.stringify(toEvalSetLine(base));
    expect(() => parseEvalSetJsonl(`${good}\n{"id":"x"}\n`)).toThrow("line 2");
    expect(evalSetLineSchema.safeParse({}).success).toBe(false);
  });
});
