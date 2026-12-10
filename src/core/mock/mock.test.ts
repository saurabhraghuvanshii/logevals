import { describe, expect, it } from "vitest";
import { createRng } from "../random";
import { detectSyntheticTask, oracleAnswer, parseInvoice } from "./oracle";
import { generateCase, SYNTHETIC_TASKS, TRIAGE_LABELS, triageTemplateLabel } from "./synthetic";

describe("synthetic workload", () => {
  it("generates the same cases for the same seed", () => {
    const a = SYNTHETIC_TASKS.map((t) => generateCase(t, createRng(7)));
    const b = SYNTHETIC_TASKS.map((t) => generateCase(t, createRng(7)));
    expect(a).toEqual(b);
  });

  it("gives each task its own system prompt and shape", () => {
    const rng = createRng(3);
    for (const task of SYNTHETIC_TASKS) {
      const c = generateCase(task, rng);
      expect(detectSyntheticTask(c.messages)).toBe(task);
      expect(Boolean(c.tools)).toBe(task === "orders");
      expect(Boolean(c.responseFormat)).toBe(task === "invoice");
    }
  });
});

describe("oracle", () => {
  const rng = createRng(11);
  const cases = Array.from({ length: 200 }, (_, i) =>
    generateCase(SYNTHETIC_TASKS[i % 4] ?? "triage", rng),
  );

  it("labels every triage message with a known label from its template", () => {
    for (const c of cases.filter((x) => x.task === "triage")) {
      const label = oracleAnswer(c.messages)?.content;
      expect(TRIAGE_LABELS).toContain(label);
      const user = c.messages.at(-1)?.content;
      expect(typeof user === "string" && triageTemplateLabel(user)).toBe(label);
    }
  });

  it("extracts all invoice fields, with a total equal to the sum of the lines", () => {
    for (const c of cases.filter((x) => x.task === "invoice")) {
      const text = String(c.messages.at(-1)?.content);
      const fields = parseInvoice(text);
      expect(fields).not.toBeNull();
      const lineSum = [...text.matchAll(/qty (\d+) x (\d+)\.00/g)].reduce(
        (s, m) => s + Number(m[1]) * Number(m[2]),
        0,
      );
      expect(fields?.total).toBe(lineSum);
      expect(JSON.parse(oracleAnswer(c.messages)?.content ?? "")).toEqual(fields);
    }
  });

  it("calls the right tool with IDs from the message", () => {
    for (const c of cases.filter((x) => x.task === "orders")) {
      const user = String(c.messages.at(-1)?.content);
      const call = oracleAnswer(c.messages)?.toolCalls[0];
      expect(call).toBeDefined();
      const args = JSON.parse(call?.function.arguments ?? "{}") as Record<string, string>;
      if (/TRK/.test(user)) expect(call?.function.name).toBe("track_shipment");
      else if (/cancel/i.test(user)) expect(call?.function.name).toBe("cancel_order");
      else expect(call?.function.name).toBe("get_order_status");
      for (const id of Object.values(args).filter((v) => /^(OD|TRK)/.test(v)))
        expect(user).toContain(id);
    }
  });

  it("answers cooking questions in prose and ignores non-synthetic requests", () => {
    const cooking = cases.find((x) => x.task === "cooking");
    expect(cooking && oracleAnswer(cooking.messages)?.content?.split("\n").length).toBeGreaterThan(
      3,
    );
    expect(oracleAnswer([{ role: "user", content: "hello" }])).toBeNull();
  });
});
