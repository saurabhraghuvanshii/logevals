import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { reportFromParams } from "@/lib/report";
import { testDb } from "@/test/db";
import { runMockPipeline } from "@/test/pipeline";
import { ReportView } from "./report-view";

let db: Db;
let close: () => void;
beforeEach(() => ({ db, close } = testDb()));
afterEach(() => close());

const FIXTURE = "fixtures/logs/four-groups.jsonl";

/** Every prompt and answer string in the fixture that is long enough to be log content. */
function logStrings(): string[] {
  const out = new Set<string>();
  const walk = (v: unknown, key: string | null) => {
    if (typeof v === "string") {
      if (
        (key === "content" || key === "output" || key === "arguments" || key === "text") &&
        v.length >= 16
      )
        out.add(v.slice(0, 40));
      return;
    }
    if (Array.isArray(v)) v.forEach((x) => walk(x, key));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  for (const line of readFileSync(FIXTURE, "utf8").split("\n")) {
    if (line.trim()) walk(JSON.parse(line), null);
  }
  return [...out];
}

describe("share link view", () => {
  it("renders the report without any prompt or response text", async () => {
    const { runId } = await runMockPipeline(db, { file: FIXTURE });
    const result = reportFromParams(db, runId, {});
    if ("status" in result) throw new Error(result.message);
    const html = renderToStaticMarkup(<ReportView report={result.report} />);
    expect(html).toContain("Per task");
    expect(html).toContain("MOCK RUN");
    expect(html).not.toContain("Review cases");
    const strings = logStrings();
    expect(strings.length).toBeGreaterThan(20);
    const leaked = strings.filter(
      (s) =>
        html.includes(
          s
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;"),
        ) || html.includes(s),
    );
    expect(leaked).toEqual([]);
  });
});
