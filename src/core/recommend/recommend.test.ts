import { describe, expect, it } from "vitest";
import type { GroupStats } from "../score/stats";
import { capacityProfile, compareToLimits, peakConcurrency } from "./capacity";
import { latencyStats, meanCost, pairedSaving, projectVolume } from "./money";
import { pickPerCluster, type CandidateInput } from "./pick";
import { fixtureInputs, group } from "@/test/reportFixture";
import { buildReport } from "./report";

const cand = (
  modelId: string,
  quality: GroupStats | null,
  cost: number | null,
  p95 = 1000,
): CandidateInput => ({ modelId, quality, costPerRequest: cost, p95TotalMs: p95 });

describe("pickPerCluster", () => {
  const bar = { bar: 0.9 };

  it("keeps the incumbent when no candidate passes, and names the closest", () => {
    const d = pickPerCluster(
      [cand("a", group("c", "a", 17, 20), 1), cand("b", group("c", "b", 10, 20), 1)],
      5,
      bar,
    );
    expect(d.decision).toBe("keep");
    expect(d.chosen).toBeNull();
    expect(d.closest?.modelId).toBe("a");
    expect(d.closest?.reasons[0]).toMatch(/quality 85% is below the bar of 90%/);
  });

  it("switches to the one candidate that passes", () => {
    const d = pickPerCluster(
      [cand("a", group("c", "a", 19, 20), 2), cand("b", group("c", "b", 15, 20), 1)],
      5,
      bar,
    );
    expect(d).toMatchObject({ decision: "switch", chosen: { modelId: "a" } });
  });

  it("picks the cheaper of two passing candidates, then the faster on a tie", () => {
    const two = [
      cand("pricey", group("c", "pricey", 20, 20), 3),
      cand("cheap", group("c", "cheap", 19, 20), 1),
    ];
    expect(pickPerCluster(two, 5, bar).chosen?.modelId).toBe("cheap");
    const tie = [
      cand("slow", group("c", "slow", 20, 20), 1, 900),
      cand("fast", group("c", "fast", 20, 20), 1, 400),
    ];
    expect(pickPerCluster(tie, 5, bar).chosen?.modelId).toBe("fast");
  });

  it("applies the data, strict, hard-check and cost rules", () => {
    const reasons = (c: CandidateInput, inc: number | null = 5, strict = true) =>
      pickPerCluster([c], inc, { ...bar, strict }).closest?.reasons ?? [];
    expect(reasons(cand("x", group("c", "x", 5, 5), 1))).toEqual([
      "insufficient data (5 scored cases)",
    ]);
    const wide = group("c", "x", 19, 20, { interval: [0.8, 1] });
    expect(reasons(cand("x", wide, 1))[0]).toMatch(/lower bound 80% is below 85% \(strict mode\)/);
    expect(pickPerCluster([cand("x", wide, 1)], 5, { ...bar, strict: false }).decision).toBe(
      "switch",
    );
    expect(reasons(cand("x", group("c", "x", 20, 20, { hardCheckFailed: 1 }), 1))[0]).toMatch(
      /hard checks failed on 5% of cases/,
    );
    expect(reasons(cand("x", group("c", "x", 20, 20), 6))).toEqual([
      "not cheaper than the incumbent",
    ]);
    expect(reasons(cand("x", group("c", "x", 20, 20), null))).toEqual(["price unknown"]);
  });
});

describe("money", () => {
  const day = 86_400_000;
  const t0 = Date.UTC(2026, 10, 1);

  it("scales the log window to 30 days per cluster", () => {
    const records = [
      { clusterId: "a", ts: new Date(t0) },
      { clusterId: "a", ts: new Date(t0 + 3 * day) },
      { clusterId: "b", ts: new Date(t0 + 6 * day) },
    ];
    const v = projectVolume(records);
    if (v.source !== "log_window") throw new Error("expected log window");
    expect(v.windowDays).toBe(6);
    expect(v.perCluster.get("a")).toBeCloseTo(10, 10);
    expect(v.total).toBeCloseTo(15, 10);
  });

  it("needs a monthly volume when timestamps are missing", () => {
    const records = [
      { clusterId: "a", ts: null },
      { clusterId: "b", ts: null },
      { clusterId: "b", ts: null },
      { clusterId: "b", ts: null },
    ];
    expect(projectVolume(records).source).toBe("unavailable");
    const v = projectVolume(records, { monthlyVolume: 1000 });
    expect(v).toMatchObject({ source: "user", total: 1000 });
    if (v.source !== "user") throw new Error("expected user volume");
    expect(v.perCluster.get("b")).toBe(750);
  });

  it("computes the paired saving with a seeded range around it", () => {
    const pairs = [
      { incumbent: 10, candidate: 4 },
      { incumbent: 10, candidate: 6 },
      { incumbent: 10, candidate: 5 },
    ];
    const r = pairedSaving(pairs, { seed: "s" });
    expect(r?.mid).toBeCloseTo(5, 10);
    expect(r?.low).toBeGreaterThanOrEqual(4);
    expect(r?.high).toBeLessThanOrEqual(6);
    expect(pairedSaving(pairs, { seed: "s" })).toEqual(r);
    expect(pairedSaving([])).toBeNull();
    expect(meanCost([1, null])).toBeNull();
    expect(meanCost([1, 3])).toBe(2);
  });

  it("reports latency percentiles", () => {
    const rows = [100, 200, 300, 400].map((t) => ({ ttftMs: t / 2, totalMs: t }));
    expect(latencyStats(rows)).toEqual({
      ttftMs: { p50: 100, p95: 200 },
      totalMs: { p50: 200, p95: 400 },
    });
  });
});

describe("capacity", () => {
  const base = Date.UTC(2026, 10, 2, 0, 0); // a Monday, 00:00 UTC

  it("finds a known peak in 1-minute buckets", () => {
    const points = [
      ...Array.from({ length: 10 }, (_, i) => ({
        ts: new Date(base + i * 60_000),
        promptTokens: 100,
        completionTokens: 0,
      })),
      // 6 requests in minute 14:05 on the same day: the peak.
      ...Array.from({ length: 6 }, (_, i) => ({
        ts: new Date(base + (14 * 60 + 5) * 60_000 + i * 1000),
        promptTokens: 500,
        completionTokens: 500,
      })),
    ];
    const p = capacityProfile(points);
    if (!p.available) throw new Error("expected a profile");
    expect(p.peakRpm).toBe(6);
    expect(p.peakTpm).toBe(6000);
    expect(p.peakMinute).toBe(new Date(base + (14 * 60 + 5) * 60_000).toISOString());
    expect(p.windowMinutes).toBe(14 * 60 + 6);
    expect(p.avgRpm).toBeCloseTo(16 / 846, 10);
    expect(p.peakToAverage).toBeCloseTo(6 / (16 / 846), 6);
    expect(p.busiestHourUtc).toBe(0);
    expect(p.busiestWeekdayUtc).toBe(1);
    expect(capacityProfile([{ ts: null, promptTokens: 1, completionTokens: 1 }]).available).toBe(
      false,
    );
  });

  it("estimates concurrency and says which limits peak load would hit", () => {
    expect(peakConcurrency(600, 2500)).toBe(25);
    const checks = compareToLimits(
      { peakRpm: 600, peakTpm: 400_000, peakConcurrency: 25 },
      { source: "test", requestsPerMinute: 300, tokensPerMinute: 1_000_000, concurrentRequests: 8 },
    );
    expect(checks.map((c) => [c.limit, c.exceeded])).toEqual([
      ["requests per minute", true],
      ["tokens per minute", false],
      ["concurrent requests", true],
    ]);
    expect(checks[0]?.sentence).toMatch(/600, above the limit of 300/);
    expect(checks[1]?.sentence).toMatch(/within the limit of 1,000,000 \(40% used\)/);
    const unknown = compareToLimits(
      { peakRpm: null, peakTpm: 10, peakConcurrency: 1 },
      { source: "x", requestsPerMinute: 1, tokensPerMinute: null, concurrentRequests: 1 },
    );
    expect(unknown.map((c) => c.exceeded)).toEqual([null, null, false]);
  });
});

describe("buildReport", () => {
  it("matches a hand calculation on the small fixture", () => {
    const r = buildReport(fixtureInputs(), { bar: 0.9 });
    // Monthly volume: 60 x 3 = 180 triage, 40 x 3 = 120 chat.
    const [triage, chat] = r.clusters;
    expect(triage).toMatchObject({
      decision: "switch",
      recommendedModel: "small",
      monthlyVolume: 180,
    });
    expect(chat).toMatchObject({ decision: "keep", recommendedModel: "big", monthlyVolume: 120 });
    // Current: 180 x 0.002 + 120 x 0.01 = 0.36 + 1.2 = 1.56. Saving: 180 x 0.0015 = 0.27.
    expect(r.summary.currentMonthlyUsd).toBeCloseTo(1.56, 10);
    expect(r.summary.savingsMonthlyUsd?.mid).toBeCloseTo(0.27, 10);
    // Constant costs: the range collapses to the point.
    expect(r.summary.savingsMonthlyUsd?.low).toBeCloseTo(0.27, 10);
    expect(r.summary.projectedMonthlyUsd?.mid).toBeCloseTo(1.29, 10);
    expect(r.summary.savingsPct).toBeCloseTo(0.27 / 1.56, 10);
    expect(r.summary.trafficShareMovable).toBe(0.6);
    expect(triage?.costChangePct).toBeCloseTo(-0.75, 10);
    expect(triage?.latency.recommended.totalMs.p95).toBe(500);
    expect(chat?.notes[0]).toMatch(/quality 75% is below the bar of 90%/);
    expect(r.limitations.join(" ")).toMatch(/incumbent's logged answer is the reference/);
    expect(r.limitations.join(" ")).toMatch(/Judge model: judge-x/);
  });

  it("recomputes for other bars without re-running anything", () => {
    const r = buildReport(fixtureInputs(), { bar: 0.9 });
    expect(r.sensitivity.map((s) => [s.bar, s.switched])).toEqual([
      [0.85, 1],
      [0.9, 1],
      [0.92, 1],
      [0.95, 1],
    ]);
    const low = buildReport(fixtureInputs(), { bar: 0.7, strict: false });
    expect(low.clusters.map((c) => c.decision)).toEqual(["switch", "switch"]);
  });

  it("shows price unknown and leaves the cluster out of savings", () => {
    const inputs = fixtureInputs();
    const replays = inputs.replays.map((r) =>
      r.clusterId === "triage" && r.modelId === "big" ? { ...r, costUsd: null } : r,
    );
    const r = buildReport({ ...inputs, replays }, { bar: 0.9 });
    expect(r.clusters[0]?.costPerRequest.incumbent).toBeNull();
    expect(r.summary.excluded).toEqual([
      { clusterId: "triage", label: "Ticket triage", reason: "incumbent price unknown" },
    ]);
    expect(r.summary.currentMonthlyUsd).toBeCloseTo(1.2, 10);
    // An unpriced candidate is never picked.
    const noPrice = fixtureInputs({
      replays: inputs.replays.map((x) => (x.modelId === "small" ? { ...x, costUsd: null } : x)),
    });
    const r2 = buildReport(noPrice, { bar: 0.9 });
    expect(r2.clusters[0]?.decision).toBe("keep");
    expect(r2.clusters[0]?.notes).toContain("price unknown");
  });

  it("asks for a monthly volume when timestamps are missing", () => {
    const inputs = fixtureInputs();
    const logs = inputs.logs.map((l) => ({ ...l, ts: null }));
    const r = buildReport({ ...inputs, logs }, { bar: 0.9 });
    expect(r.volume.source).toBe("unavailable");
    expect(r.summary.currentMonthlyUsd).toBeNull();
    expect(r.capacity.total.available).toBe(false);
    const given = buildReport({ ...inputs, logs }, { bar: 0.9, monthlyVolume: 1000 });
    expect(given.summary.savingsMonthlyUsd?.mid).toBeCloseTo(600 * 0.0015, 10);
  });
});
