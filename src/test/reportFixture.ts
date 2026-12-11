import type { ReportInputs, ReportReplay } from "@/core/recommend/report";
import type { GroupStats } from "@/core/score/stats";

/** Quality stats for one (cluster, model): `pass` of `n` cases non-inferior. */
export function group(
  clusterId: string,
  modelId: string,
  pass: number,
  n: number,
  opts: { interval?: [number, number]; hardCheckFailed?: number } = {},
): GroupStats {
  const rate = n === 0 ? null : pass / n;
  const strata = { scored: 0, better: 0, equal: 0, worse: 0, rate: null };
  return {
    clusterId,
    modelId,
    scored: n,
    better: 0,
    equal: pass,
    worse: n - pass,
    rate,
    interval: opts.interval ?? (rate === null ? null : [rate, rate]),
    insufficientData: n < 20,
    overridden: 0,
    byStratum: { typical: strata, diverse: strata, hard: strata },
    failedChecks: {},
    hardCheckFailed: opts.hardCheckFailed ?? 0,
  };
}

/**
 * Small fixture with numbers easy to check by hand: two clusters, one candidate,
 * 20 cases each, a 10-day log window.
 */
export function fixtureInputs(over: Partial<ReportInputs> = {}): ReportInputs {
  const day = 86_400_000;
  const t0 = Date.UTC(2026, 10, 1);
  const replays: ReportReplay[] = [];
  for (const [cluster, incCost, candCost] of [
    ["triage", 0.002, 0.0005],
    ["chat", 0.01, 0.004],
  ] as const) {
    for (let i = 0; i < 20; i++) {
      const caseId = `${cluster}-${i}`;
      const base = {
        clusterId: cluster,
        caseId,
        status: "ok" as const,
        ttftMs: 100,
        droppedParams: [],
      };
      replays.push({ ...base, modelId: "big", costUsd: incCost, totalMs: 1000 });
      replays.push({ ...base, modelId: "small", costUsd: candCost, totalMs: 500 });
    }
  }
  return {
    run: {
      id: "r1",
      profile: "real",
      qualityBar: 0.9,
      pricesAsOf: "2026-12-01T00:00:00.000Z",
      rerunIncumbent: true,
    },
    models: [
      { id: "big", label: "Big", role: "incumbent", inputPricePerMTok: 10, outputPricePerMTok: 50 },
      {
        id: "small",
        label: "Small",
        role: "candidate",
        inputPricePerMTok: 1,
        outputPricePerMTok: 5,
      },
    ],
    clusters: [
      {
        id: "triage",
        label: "Ticket triage",
        taskKind: "classification",
        size: 60,
        trafficShare: 0.6,
      },
      { id: "chat", label: "Support chat", taskKind: "chat", size: 40, trafficShare: 0.4 },
    ],
    // Triage passes (20/20); chat does not (15/20).
    quality: [group("triage", "small", 20, 20), group("chat", "small", 15, 20)],
    replays,
    // 100 records over exactly 10 days: x3 for a month.
    logs: Array.from({ length: 100 }, (_, i) => ({
      clusterId: i < 60 ? "triage" : "chat",
      ts: new Date(t0 + (i === 99 ? 10 * day : Math.floor((i * 10 * day) / 100))),
      promptTokens: 100,
      completionTokens: 20,
    })),
    caseTokens: new Map(),
    judge: { models: ["judge-x"], calls: 40, costUsd: 0.5 },
    limits: {
      source: "test",
      requestsPerMinute: 300,
      tokensPerMinute: 1_000_000,
      concurrentRequests: 8,
    },
    ...over,
  };
}
