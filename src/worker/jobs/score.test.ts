import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { replayOne } from "@/core/replay/replayOne";
import { GatewayHttpError } from "@/core/replay/types";
import type { JudgeCall } from "@/core/score/judge";
import type { Db } from "@/db/client";
import { createRun } from "@/db/runs";
import { getRunScores, overrideScore } from "@/db/scores";
import { evalCases, projects, replays, runs, scores } from "@/db/schema";
import { loadModelProfile } from "@/lib/models";
import { fakeEmbedder } from "@/test/fakeEmbedder";
import { mockTransport, type MockTransport } from "@/test/mockTransport";
import { testContext, testDb } from "@/test/db";
import { createClusterJob } from "./cluster";
import { ingestJob } from "./ingest";
import { createReplayJob } from "./replay";
import { RunStoppedError } from "./runControl";
import { sampleJob } from "./sample";
import { createScoreJob } from "./score";

let db: Db;
let close: () => void;
beforeEach(() => ({ db, close } = testDb()));
afterEach(() => close());

function fakeJob(type: string, payload: unknown) {
  return {
    id: "j",
    type,
    payload,
    status: "running" as const,
    progress: null,
    error: null,
    lockedAt: null,
    createdAt: new Date(),
    finishedAt: null,
  };
}

const profile = loadModelProfile("mock");
const judgeModel = {
  id: "mock/judge",
  supportsTools: false,
  supportsJsonMode: false,
  inputPricePerMTok: 0.5,
  outputPricePerMTok: 2,
};

/** The mock judge reached through the same replay path the worker uses. */
function judgeVia(transport: MockTransport): JudgeCall {
  return async (messages, signal) => {
    const r = await replayOne(transport, { messages, temperature: 0 }, judgeModel, {
      timeoutMs: 5000,
      signal,
      minRetryMs: 1,
    });
    return { text: r.output.content ?? "", costUsd: r.costUsd, catalogCostUsd: r.catalogCostUsd };
  };
}

async function score(
  runId: string,
  judge: JudgeCall,
  opts: { signal?: AbortSignal; model?: string } = {},
) {
  const progress: unknown[] = [];
  const job = createScoreJob(() => ({
    judge,
    judgeModel: opts.model ?? "mock/judge",
    concurrency: 4,
    cancelPollMs: 5,
  }));
  await job(fakeJob("score", { runId }), {
    ...testContext(db, progress),
    signal: opts.signal ?? new AbortController().signal,
  });
  return progress;
}

const runRow = (runId: string) => db.select().from(runs).where(eq(runs.id, runId)).get();
const scoreRows = (runId: string) =>
  db
    .select({
      s: scores,
      modelId: replays.modelId,
      replayStatus: replays.status,
      clusterId: evalCases.clusterId,
    })
    .from(scores)
    .innerJoin(replays, eq(replays.id, scores.replayId))
    .innerJoin(evalCases, eq(evalCases.id, replays.evalCaseId))
    .where(eq(scores.runId, runId))
    .all();

let runId: string;
let candidateReplays: number;

beforeEach(async () => {
  db.insert(projects).values({ id: "p1", name: "test" }).run();
  await ingestJob(
    fakeJob("ingest", { projectId: "p1", filePath: "fixtures/logs/four-groups.jsonl" }),
    testContext(db),
  );
  const embedder = fakeEmbedder();
  await createClusterJob(() => ({
    embeddingModel: embedder.model,
    loadEmbedder: async () => embedder,
    complete: async () => '{"label": "Task", "description": "A task."}',
  }))(fakeJob("cluster", { projectId: "p1" }), testContext(db));
  await sampleJob(fakeJob("sample", { projectId: "p1", maxCases: 10 }), testContext(db));
  runId = createRun(db, {
    projectId: "p1",
    profile: "mock",
    qualityBar: 0.92,
    rerunIncumbent: true,
    estimateUsd: 0,
    pricesAsOf: profile.catalog.syncedAt,
    models: profile.models,
  });
  await createReplayJob(() => ({
    transport: mockTransport(),
    concurrency: 4,
    minRetryMs: 1,
    cancelPollMs: 5,
  }))(fakeJob("replay", { runId }), testContext(db));
  candidateReplays = db
    .select()
    .from(replays)
    .where(eq(replays.runId, runId))
    .all()
    .filter((r) => r.modelId !== profile.incumbent?.id).length;
});

describe("score job", () => {
  it("scores every candidate replay and marks the run done", async () => {
    const transport = mockTransport();
    const progress = await score(runId, judgeVia(transport));
    const rows = scoreRows(runId);
    expect(rows).toHaveLength(candidateReplays);
    expect(rows.some((r) => r.modelId === profile.incumbent?.id)).toBe(false);
    expect(rows.every((r) => r.s.verdict !== null)).toBe(true);
    expect(runRow(runId)).toMatchObject({ status: "done", error: null });
    expect(progress.at(-1)).toMatchObject({ stage: "score", done: candidateReplays });

    // Skipped replays (no tools) count as worse; no judge call for anything the checks decided.
    const skipped = rows.filter((r) => r.replayStatus === "skipped");
    expect(skipped.length).toBeGreaterThan(0);
    expect(skipped.every((r) => r.s.verdict === "worse" && r.s.method === "unsupported")).toBe(
      true,
    );
    expect(rows.filter((r) => r.s.method !== "judge").every((r) => r.s.judgeCalls === 0)).toBe(
      true,
    );
    expect(
      rows.filter((r) => r.s.method === "hard_check").every((r) => r.s.verdict === "worse"),
    ).toBe(true);
    const judged = rows.filter((r) => r.s.method === "judge");
    expect(judged.length).toBeGreaterThan(0);
    expect(judged.every((r) => r.s.judgeVotes?.length === 2 && r.s.judgeCalls >= 2)).toBe(true);
    expect(judged.every((r) => (r.s.judgeCostUsd ?? 0) > 0)).toBe(true);
    // Transport calls = recorded judge calls, plus the mock's rare 503s on first tries.
    const judgeCalls = judged.reduce((n, r) => n + r.s.judgeCalls, 0);
    expect(transport.calls).toBeGreaterThanOrEqual(judgeCalls);
    expect(transport.calls).toBeLessThan(judgeCalls + 6);

    const stats = getRunScores(db, runId);
    expect(stats?.unscored).toEqual({ replayErrors: 0, judgeErrors: 0, pending: 0 });
    expect(stats?.judge.costUsd).toBeGreaterThan(0);
    for (const g of stats?.groups ?? []) {
      expect(g.rate).not.toBeNull();
      expect(g.interval).not.toBeNull();
      expect(g.scored).toBeGreaterThan(0);
      expect(g.insufficientData).toBe(g.scored < 20);
    }
    const tiny = stats?.groups.filter((g) => g.modelId === "mock/tiny-notools") ?? [];
    expect(tiny.some((g) => g.rate === 0 && g.failedChecks.replayable)).toBe(true);
  });

  it("resumes after the worker stops without re-judging finished cases", async () => {
    const shutdown = new AbortController();
    const first = mockTransport((call) => {
      if (call === 12) shutdown.abort();
    });
    await expect(score(runId, judgeVia(first), { signal: shutdown.signal })).rejects.toThrow(
      RunStoppedError,
    );
    const before = scoreRows(runId).filter((r) => r.s.verdict !== null);
    expect(before.length).toBeLessThan(candidateReplays);
    expect(runRow(runId)?.status).toBe("running");

    const second = mockTransport();
    await score(runId, judgeVia(second));
    const after = scoreRows(runId);
    expect(after).toHaveLength(candidateReplays);
    expect(runRow(runId)?.status).toBe("done");
    const judgedBefore = before.filter((r) => r.s.method === "judge").length;
    const judgedAll = after.filter((r) => r.s.method === "judge").length;
    // Two calls per newly judged case (plus rare retries); none for cases judged before.
    expect(second.calls).toBeGreaterThanOrEqual(2 * (judgedAll - judgedBefore));
    expect(second.calls).toBeLessThan(2 * (judgedAll - judgedBefore) + 6);
  });

  it("refuses a judge that is also a candidate", async () => {
    const transport = mockTransport();
    await score(runId, judgeVia(transport), { model: "mock/fast-small" });
    expect(runRow(runId)).toMatchObject({ status: "failed" });
    expect(runRow(runId)?.error).toMatch(/also a candidate/);
    expect(transport.calls).toBe(0);
    expect(scoreRows(runId)).toEqual([]);
  });

  it("stops when the judge's gateway is out of credit, and a re-run finishes", async () => {
    const broke = mockTransport(() => {
      throw new GatewayHttpError(429, new Headers(), { code: "insufficient_quota" }, "HTTP 429");
    });
    await score(runId, judgeVia(broke));
    expect(runRow(runId)?.status).toBe("failed");
    expect(runRow(runId)?.error).toMatch(/judge's gateway reports no credit/);
    expect(broke.calls).toBeLessThanOrEqual(8);
    const stats = getRunScores(db, runId);
    expect(stats?.unscored.judgeErrors).toBeGreaterThan(0);

    await score(runId, judgeVia(mockTransport()));
    expect(runRow(runId)?.status).toBe("done");
    expect(getRunScores(db, runId)?.unscored).toEqual({
      replayErrors: 0,
      judgeErrors: 0,
      pending: 0,
    });
  });

  it("keeps the verdict unset when the judge returns invalid JSON twice", async () => {
    await score(runId, async () => ({ text: "not json", costUsd: 0.0001, catalogCostUsd: null }));
    const judged = scoreRows(runId).filter((r) => r.s.judgeError !== null);
    expect(judged.length).toBeGreaterThan(0);
    expect(judged.every((r) => r.s.verdict === null && r.s.judgeError === "invalid_output")).toBe(
      true,
    );
    expect(getRunScores(db, runId)?.unscored.judgeErrors).toBe(judged.length);
  });

  it("uses a reviewer's override in the stats and keeps it on re-scoring", async () => {
    await score(runId, judgeVia(mockTransport()));
    const target =
      scoreRows(runId).find((r) => r.s.verdict === "worse" && r.s.method === "judge") ??
      scoreRows(runId).find((r) => r.s.verdict === "worse");
    if (!target) throw new Error("expected a worse verdict");
    const groupOf = () =>
      getRunScores(db, runId)?.groups.find(
        (g) => g.clusterId === target.clusterId && g.modelId === target.modelId,
      );
    const was = groupOf();
    overrideScore(db, target.s.id, { verdict: "equal", note: "candidate is right" });
    expect(getRunScores(db, runId)?.byMethod.override).toBe(1);
    expect(groupOf()).toMatchObject({
      worse: (was?.worse ?? 0) - 1,
      equal: (was?.equal ?? 0) + 1,
      overridden: 1,
    });

    // Re-scoring a run leaves overrides alone and the original verdict is kept beside it.
    await score(runId, judgeVia(mockTransport()));
    const row = db.select().from(scores).where(eq(scores.id, target.s.id)).get();
    expect(row).toMatchObject({
      verdict: "worse",
      overrideVerdict: "equal",
      overrideNote: "candidate is right",
    });
    overrideScore(db, target.s.id, { verdict: null });
    expect(getRunScores(db, runId)?.byMethod.override).toBeUndefined();
  });
});
