import { createContext, runInContext } from "node:vm";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { buildReport } from "@/core/recommend/report";
import { fixtureInputs } from "@/test/reportFixture";
import { reportToMarkdown } from "./reportMarkdown";
import {
  buildRouterSnippet,
  keyName,
  policyTimeoutMs,
  toRouterPlusPolicies,
  toRoutingJson,
} from "./routing";

const report = buildReport(fixtureInputs(), { bar: 0.9 });

describe("routing.json", () => {
  it("maps each task to its model with the evidence", () => {
    const json = toRoutingJson(report);
    expect(json.routes).toEqual([
      expect.objectContaining({
        cluster: "Ticket triage",
        model: "small",
        decision: "switch",
        evidence: { nonInferiorityRate: 1, interval95: [1, 1], scoredCases: 20 },
      }),
      expect.objectContaining({
        cluster: "Support chat",
        model: "big",
        decision: "keep",
        evidence: { reason: expect.stringMatching(/below the bar/) },
      }),
    ]);
  });
});

describe("RouterPlus policies", () => {
  it("emits one policy per task with the documented fields", () => {
    const out = toRouterPlusPolicies(report, new Set(["big"]));
    expect(out.howToApply).toMatch(/POST \/api\/routing-policies\/\{id\}\/bind/);
    expect(out.policies).toEqual([
      {
        name: "logs-to-evals: Ticket triage",
        cluster: "Ticket triage",
        apiKeyEnv: "ROUTERPLUS_KEY_TICKET_TRIAGE",
        policy: {
          models: ["small", "big"],
          funding: "house_only",
          allow_fallbacks: true,
          max_attempts: 3,
          timeout_ms: 2000,
        },
        warning: "Not in the RouterPlus catalog: small",
      },
      {
        name: "logs-to-evals: Support chat",
        cluster: "Support chat",
        apiKeyEnv: "ROUTERPLUS_KEY_SUPPORT_CHAT",
        policy: {
          models: ["big"],
          funding: "house_only",
          allow_fallbacks: true,
          max_attempts: 3,
          timeout_ms: 3000,
        },
      },
    ]);
  });

  it("keeps timeouts inside RouterPlus's 1s to 600s range", () => {
    expect(policyTimeoutMs(10)).toBe(1000);
    expect(policyTimeoutMs(1234)).toBe(4000);
    expect(policyTimeoutMs(1_000_000)).toBe(600_000);
    expect(policyTimeoutMs(null)).toBe(600_000);
    expect(keyName("Order lookup / tools!")).toBe("ROUTERPLUS_KEY_ORDER_LOOKUP_TOOLS");
  });
});

type Route = { cluster: string; model: string; keyEnv: string };

/** Compiles the generated router.ts and returns its routeRequest. */
function loadRouter(source: string) {
  const js = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      strict: true,
    },
    reportDiagnostics: true,
  });
  expect(js.diagnostics ?? []).toEqual([]);
  const exports: Record<string, unknown> = {};
  runInContext(js.outputText, createContext({ exports, Math }));
  return exports.routeRequest as (messages: unknown[], embedding?: number[]) => Route;
}

describe("router.ts snippet", () => {
  const source = buildRouterSnippet(report, [
    { label: "Ticket triage", systemPrompts: ["Classify the ticket."], centroid: [1, 0, 0] },
    {
      label: "Support chat",
      systemPrompts: ["You are a support agent.", "Be kind."],
      centroid: [0, 1, 0],
    },
  ]);
  const route = loadRouter(source);

  it("compiles with no imports", () => {
    expect(source).not.toMatch(/^import /m);
  });

  it("routes by system prompt to the task's model and key", () => {
    expect(
      route([
        { role: "system", content: "Classify the ticket." },
        { role: "user", content: "I was charged twice" },
      ]),
    ).toEqual({ cluster: "Ticket triage", model: "small", keyEnv: "ROUTERPLUS_KEY_TICKET_TRIAGE" });
    expect(route([{ role: "system", content: [{ type: "text", text: "Be kind." }] }]).model).toBe(
      "big",
    );
  });

  it("falls back to the nearest centroid, then to the incumbent", () => {
    const unknown = [{ role: "system", content: "Something new" }];
    expect(route(unknown, [0.9, 0.1, 0]).cluster).toBe("Ticket triage");
    expect(route(unknown, [0.1, 0.9, 0]).cluster).toBe("Support chat");
    expect(route(unknown)).toEqual({
      cluster: "default",
      model: "big",
      keyEnv: "ROUTERPLUS_KEY_DEFAULT",
    });
  });
});

describe("report.md", () => {
  it("has the summary, table, sensitivity, capacity, method and limitations", () => {
    const md = reportToMarkdown(report);
    for (const heading of [
      "# Model routing report",
      "## Summary",
      "## Per task",
      "### Why the incumbent stays",
      "## Sensitivity to the quality bar",
      "## Capacity",
      "## Method",
      "## Limitations",
    ]) {
      expect(md).toContain(heading);
    }
    expect(md).toContain(
      "| Ticket triage | 60% | small | 100.0% (100%–100%, n=20) | $2.00 → $0.50 | -75% |",
    );
    expect(md).toContain("- Savings: $0.27 (range $0.27 to $0.27)/month (17%)");
    expect(
      reportToMarkdown(
        buildReport(
          { ...fixtureInputs(), run: { ...fixtureInputs().run, profile: "mock" } },
          { bar: 0.9 },
        ),
      ),
    ).toContain("MOCK RUN");
  });
});
