/**
 * Regenerates the synthetic test fixtures in fixtures/logs/. All content is fake.
 * Usage: pnpm tsx scripts/make-fixtures.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { oracleAnswer } from "@/core/mock/oracle";
import { generateCase, SYNTHETIC_TASKS, type SyntheticCase } from "@/core/mock/synthetic";
import { createRng, type Rng } from "@/core/random";

const INCUMBENT = "fixture/incumbent-model";

function toResponseMessage(c: SyntheticCase) {
  const answer = oracleAnswer(c.messages);
  if (!answer) throw new Error("fixture case is not synthetic");
  return answer.toolCalls.length > 0
    ? { role: "assistant", content: answer.content, tool_calls: answer.toolCalls }
    : { role: "assistant", content: answer.content };
}

function wrapped(c: SyntheticCase, i: number, rng: Rng, withUsage = true) {
  return {
    id: `fx_${i}`,
    timestamp: new Date(Date.UTC(2026, 10, 24) + Math.floor(rng() * 7 * 86_400_000)).toISOString(),
    model: INCUMBENT,
    request: {
      messages: c.messages,
      ...(c.tools ? { tools: c.tools } : {}),
      ...(c.responseFormat ? { response_format: c.responseFormat } : {}),
      temperature: c.temperature,
    },
    response: { choices: [{ message: toResponseMessage(c) }] },
    ...(withUsage
      ? {
          usage: {
            prompt_tokens: 100 + Math.floor(rng() * 400),
            completion_tokens: 5 + Math.floor(rng() * 200),
          },
        }
      : {}),
    latency_ms: 300 + Math.floor(rng() * 2000),
  };
}

function flat(c: SyntheticCase, i: number) {
  const message = toResponseMessage(c);
  return {
    id: `fx_${i}`,
    model: INCUMBENT,
    messages: c.messages,
    ...(c.tools ? { tools: c.tools } : {}),
    ...(c.responseFormat ? { response_format: c.responseFormat } : {}),
    output: "tool_calls" in message ? message : (message.content ?? ""),
  };
}

const lines = (rows: unknown[]) =>
  rows.map((r) => (typeof r === "string" ? r : JSON.stringify(r))).join("\n") + "\n";

function smallValid(): string {
  const rng = createRng(1);
  const rows: unknown[] = [];
  for (let i = 0; i < 48; i++) {
    const c = generateCase(SYNTHETIC_TASKS[i % 4] ?? "triage", rng);
    rows.push(i % 3 === 0 ? flat(c, i) : wrapped(c, i, rng, i % 5 !== 0));
  }
  // "other": a tool call in the output although the request declared no tools.
  rows.push({
    id: "fx_other",
    model: INCUMBENT,
    messages: [{ role: "user", content: "ping" }],
    output: {
      content: null,
      tool_calls: [{ id: "c1", type: "function", function: { name: "ping", arguments: "{}" } }],
    },
  });
  return lines(rows);
}

function mixedBad(): string {
  const rng = createRng(2);
  const good = Array.from({ length: 10 }, (_, i) =>
    wrapped(generateCase(SYNTHETIC_TASKS[i % 4] ?? "triage", rng), 100 + i, rng),
  );
  const base = good[0];
  return lines([
    ...good,
    "{not json",
    { hello: "world" },
    { messages: [{ role: "user", content: "hi" }], output: "hello" },
    { model: INCUMBENT, messages: [], output: "hello" },
    { object: "chat.completion.chunk", model: INCUMBENT, choices: [{ delta: { content: "he" } }] },
    {
      ...base,
      id: "empty",
      response: { choices: [{ message: { role: "assistant", content: "  " } }] },
    },
    { ...base, id: "huge", usage: { prompt_tokens: 50_000, completion_tokens: 10 } },
    good[1],
  ]);
}

function fourGroups(): string {
  const rng = createRng(3);
  const rows = Array.from({ length: 200 }, (_, i) =>
    wrapped(generateCase(SYNTHETIC_TASKS[i % 4] ?? "triage", rng), 1000 + i, rng),
  );
  return lines(rows);
}

mkdirSync("fixtures/logs", { recursive: true });
writeFileSync("fixtures/logs/small-valid.jsonl", smallValid());
writeFileSync("fixtures/logs/mixed-bad.jsonl", mixedBad());
writeFileSync("fixtures/logs/four-groups.jsonl", fourGroups());
process.stdout.write("fixtures written\n");
