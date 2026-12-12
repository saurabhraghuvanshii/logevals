import { describe, expect, it } from "vitest";
import { recordHash } from "../ingest/hash";
import { normaliseLine } from "../ingest/normalise";
import { detectSyntheticTask, oracleAnswer } from "../mock/oracle";
import { SYNTHETIC_TASKS } from "../mock/synthetic";
import { createRng } from "../random";
import {
  DEMO_SHARES,
  demoRequest,
  demoTimestamp,
  generateDemoRecords,
  toDemoLogLine,
} from "./workload";

const START = new Date("2026-12-01T00:00:00Z"); // a Tuesday
const opts = { records: 2000, seed: 7, start: START, days: 7 };

describe("generateDemoRecords", () => {
  const records = generateDemoRecords(opts);

  it("is deterministic for a seed", () => {
    const again = generateDemoRecords(opts);
    expect(again.map((r) => r.id + r.ts.toISOString())).toEqual(
      records.map((r) => r.id + r.ts.toISOString()),
    );
    expect(generateDemoRecords({ ...opts, seed: 8 })[0]?.messages).not.toEqual(
      records[0]?.messages,
    );
  });

  it("keeps the task shares close to the target", () => {
    for (const task of SYNTHETIC_TASKS) {
      const share = records.filter((r) => r.task === task).length / records.length;
      expect(Math.abs(share - DEMO_SHARES[task])).toBeLessThan(0.04);
    }
  });

  it("has no duplicate requests, so ingest keeps almost every record", () => {
    const hashes = new Set(records.map((r) => recordHash("m", r.messages, r.tools)));
    expect(hashes.size).toBe(records.length);
    expect(records.length).toBeGreaterThan(opts.records * 0.97);
  });

  it("gives time-ordered records with sequential ids inside the window", () => {
    expect(records[0]?.id).toBe("demo_000001");
    for (let i = 1; i < records.length; i++) {
      expect(records[i]!.ts.getTime()).toBeGreaterThanOrEqual(records[i - 1]!.ts.getTime());
    }
    expect(records[0]!.ts.getTime()).toBeGreaterThanOrEqual(START.getTime());
    expect(records.at(-1)!.ts.getTime()).toBeLessThan(START.getTime() + 7 * 86_400_000);
  });

  it("is busier at peak hours and on weekdays", () => {
    const byHour = new Array<number>(24).fill(0);
    const byDay = new Array<number>(7).fill(0);
    for (const r of records) {
      byHour[r.ts.getUTCHours()]!++;
      byDay[r.ts.getUTCDay()]!++;
    }
    expect(byHour[5]! + byHour[11]!).toBeGreaterThan(5 * (byHour[0]! + byHour[22]!));
    const weekday = (byDay[1]! + byDay[2]! + byDay[3]! + byDay[4]! + byDay[5]!) / 5;
    const weekend = (byDay[0]! + byDay[6]!) / 2;
    expect(weekday).toBeGreaterThan(1.5 * weekend);
  });

  it("sends no temperature or response_format, so no model drops a field", () => {
    const line = JSON.parse(
      toDemoLogLine(records[0]!, "m", {
        output: { content: "x", toolCalls: [] },
        usage: null,
        latencyMs: 1,
      }),
    ) as { request: Record<string, unknown> };
    expect(Object.keys(line.request).sort()).toEqual(
      records[0]!.tools ? ["messages", "tools"] : ["messages"],
    );
  });
});

describe("demoRequest", () => {
  it("keeps every request recognisable to the mock oracle", () => {
    const rng = createRng(3);
    for (const task of SYNTHETIC_TASKS) {
      for (let i = 0; i < 200; i++) {
        const request = demoRequest(task, rng);
        expect(detectSyntheticTask(request.messages)).toBe(task);
        const answer = oracleAnswer(request.messages);
        expect(answer).not.toBeNull();
      }
    }
  });

  it("keeps triage labels recognisable under the added greeting and sign-off", () => {
    const rng = createRng(9);
    const counts = new Map<string, number>();
    for (let i = 0; i < 500; i++) {
      const label = oracleAnswer(demoRequest("triage", rng).messages)?.content ?? "";
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    // Five labels drawn evenly; an unrecognised message would fall back to "other".
    expect([...counts.keys()].sort()).toEqual([
      "account",
      "billing",
      "other",
      "refund",
      "technical",
    ]);
    for (const n of counts.values()) expect(n).toBeGreaterThan(60);
    expect(counts.get("other")).toBeLessThan(140);
  });

  it("mixes in Hindi-English messages", () => {
    const rng = createRng(5);
    const texts = Array.from({ length: 400 }, () =>
      JSON.stringify(demoRequest(rng() < 0.5 ? "triage" : "cooking", rng).messages),
    );
    expect(texts.some((t) => /Jaldi dekh lijiye|Mere paas sirf/.test(t))).toBe(true);
  });

  it("includes order requests with no ID and with a tool list", () => {
    const rng = createRng(11);
    const requests = Array.from({ length: 300 }, () => demoRequest("orders", rng));
    expect(requests.every((r) => (r.tools?.length ?? 0) > 0)).toBe(true);
    const noId = requests.filter((r) => !/OD\d{6}|TRK[A-Z0-9]{8}/.test(JSON.stringify(r.messages)));
    expect(noId.length).toBeGreaterThan(5);
    expect(noId.length).toBeLessThan(60);
  });
});

describe("demoTimestamp", () => {
  it("stays inside the window", () => {
    const rng = createRng(1);
    for (let i = 0; i < 500; i++) {
      const t = demoTimestamp(rng, START, 3).getTime();
      expect(t).toBeGreaterThanOrEqual(START.getTime());
      expect(t).toBeLessThan(START.getTime() + 3 * 86_400_000);
    }
  });
});

describe("toDemoLogLine", () => {
  const [record] = generateDemoRecords({ ...opts, records: 1 });

  it("writes a line the ingester reads back unchanged", () => {
    const line = toDemoLogLine(record!, "some-model", {
      output: { content: "billing", toolCalls: [] },
      usage: { promptTokens: 42, completionTokens: 3 },
      latencyMs: 812.4,
    });
    const parsed = normaliseLine(line);
    expect(parsed.externalId).toBe(record!.id);
    expect(parsed.incumbentModel).toBe("some-model");
    expect(parsed.ts?.toISOString()).toBe(record!.ts.toISOString());
    expect(parsed.request).toEqual({
      messages: record!.messages,
      ...(record!.tools ? { tools: record!.tools } : {}),
    });
    expect(parsed.incumbentOutput).toEqual({ content: "billing", toolCalls: [] });
    expect(parsed.usage).toEqual({ promptTokens: 42, completionTokens: 3 });
    expect(parsed.tokensEstimated).toBe(false);
    expect(parsed.latencyMs).toBe(812);
  });

  it("keeps tool calls and marks the line synthetic", () => {
    const toolCalls = [
      {
        id: "call_1",
        type: "function" as const,
        function: { name: "get_order_status", arguments: '{"order_id":"OD123456"}' },
      },
    ];
    const line = JSON.parse(
      toDemoLogLine(record!, "m", {
        output: { content: null, toolCalls },
        usage: null,
        latencyMs: 5,
      }),
    ) as { synthetic: boolean; usage?: unknown; response: { choices: { message: unknown }[] } };
    expect(line.synthetic).toBe(true);
    expect(line.usage).toBeUndefined();
    expect(line.response.choices[0]?.message).toEqual({
      role: "assistant",
      content: null,
      tool_calls: toolCalls,
    });
  });
});
