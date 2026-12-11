import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GatewayHttpError } from "@/core/replay/types";
import type { Db } from "@/db/client";
import { createRun, getRunStatus } from "@/db/runs";
import { evalCases, jobs, projects, replays, runs } from "@/db/schema";
import { loadModelProfile } from "@/lib/models";
import { fakeEmbedder } from "@/test/fakeEmbedder";
import { mockTransport, type MockTransport } from "@/test/mockTransport";
import { testContext, testDb } from "@/test/db";
import { createClusterJob } from "./cluster";
import { ingestJob } from "./ingest";
import { createReplayJob, RunStoppedError } from "./replay";
import { sampleJob } from "./sample";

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

function newRun() {
  return createRun(db, {
    projectId: "p1",
    profile: "mock",
    qualityBar: 0.92,
    rerunIncumbent: true,
    estimateUsd: 0,
    pricesAsOf: profile.catalog.syncedAt,
    models: profile.models,
  });
}

async function replay(
  runId: string,
  transport: MockTransport,
  signal = new AbortController().signal,
) {
  const progress: unknown[] = [];
  const job = createReplayJob(() => ({
    transport,
    concurrency: 4,
    minRetryMs: 1,
    cancelPollMs: 5,
  }));
  await job(fakeJob("replay", { runId }), { ...testContext(db, progress), signal });
  return progress;
}

const rows = (runId: string) => db.select().from(replays).where(eq(replays.runId, runId)).all();
const runRow = (runId: string) => db.select().from(runs).where(eq(runs.id, runId)).get();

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
});

describe("replay job", () => {
  it("replays every case on every model, skipping what a model cannot run", async () => {
    const runId = newRun();
    const transport = mockTransport();
    const progress = await replay(runId, transport);
    const cases = db.select().from(evalCases).where(eq(evalCases.excluded, false)).all().length;
    const all = rows(runId);
    expect(all).toHaveLength(cases * profile.models.length);
    expect(all.filter((r) => r.status === "error")).toEqual([]);
    const skipped = all.filter((r) => r.status === "skipped");
    expect(skipped.length).toBeGreaterThan(0);
    expect(
      skipped.every((r) => r.modelId === "mock/tiny-notools" && r.skipReason === "no_tool_support"),
    ).toBe(true);
    // Replays done: the run stays running and its job now points at the queued score job.
    const run = runRow(runId);
    expect(run?.status).toBe("running");
    expect(
      db
        .select()
        .from(jobs)
        .where(eq(jobs.id, run?.jobId ?? ""))
        .get(),
    ).toMatchObject({
      type: "score",
      status: "queued",
      payload: { runId },
    });
    expect(progress.at(-1)).toMatchObject({ stage: "replay", done: all.length, total: all.length });

    const ok = all.find((r) => r.status === "ok" && r.modelId === "mock/fast-small");
    expect(ok).toMatchObject({
      finishReason: expect.any(String),
      droppedParams: [],
      costMismatch: false,
    });
    expect(ok?.costUsd).toBeGreaterThan(0);
    expect(ok?.costUsd).toBeCloseTo(ok?.catalogCostUsd ?? -1, 12);
    // 503s on first tries were retried, not recorded as failures.
    expect(all.some((r) => r.retries > 0)).toBe(true);
  });

  it("leaves cost null for a model without a price, and the status says so", async () => {
    const runId = newRun();
    await replay(runId, mockTransport());
    const status = getRunStatus(db, runId);
    const unpriced = status?.summary.find((s) => s.modelId === "mock/unpriced-beta");
    expect(unpriced?.ok).toBeGreaterThan(0);
    expect(unpriced?.costUsd).toBeNull();
    expect(unpriced?.catalogCostUsd).toBeNull();
    expect(status?.summary.find((s) => s.modelId === "mock/fast-small")?.costUsd).toBeGreaterThan(
      0,
    );
  });

  it("resumes after the worker stops without repeating successful calls", async () => {
    const runId = newRun();
    const shutdown = new AbortController();
    const first = mockTransport((call) => {
      if (call === 15) shutdown.abort();
    });
    await expect(replay(runId, first, shutdown.signal)).rejects.toThrow(RunStoppedError);
    const okBefore = rows(runId).filter((r) => r.status === "ok");
    expect(okBefore.length).toBeGreaterThan(0);
    expect(rows(runId).filter((r) => r.status === "error")).toEqual([]);

    const sent: string[] = [];
    const second = mockTransport((_call, body) => sent.push(String(body.model)));
    await replay(runId, second);
    const all = rows(runId);
    const cases = db.select().from(evalCases).where(eq(evalCases.excluded, false)).all().length;
    expect(all).toHaveLength(cases * profile.models.length);
    expect(runRow(runId)?.status).toBe("running");
    // Nothing that was ok before was sent again: calls = remaining work (+ 503 retries).
    const remaining = all.filter((r) => r.status === "ok").length - okBefore.length;
    expect(second.calls).toBeGreaterThanOrEqual(remaining);
    expect(second.calls).toBeLessThan(remaining + 10);
    const okIdsBefore = new Set(okBefore.map((r) => r.id));
    expect(all.filter((r) => okIdsBefore.has(r.id)).every((r) => r.status === "ok")).toBe(true);
  });

  it("turns rate limits into retries, not failures", async () => {
    const runId = newRun();
    const limited = new Set<string>();
    const transport = mockTransport((_call, body) => {
      const key = JSON.stringify(body);
      if (!limited.has(key)) {
        limited.add(key);
        throw new GatewayHttpError(
          429,
          new Headers({ "retry-after": "0" }),
          { code: "rate_limit_exceeded" },
          "HTTP 429",
        );
      }
    });
    await replay(runId, transport);
    const ok = rows(runId).filter((r) => r.status === "ok");
    expect(rows(runId).filter((r) => r.status === "error")).toEqual([]);
    expect(ok.every((r) => r.retries >= 1)).toBe(true);
  });

  it("stops the run when the gateway is out of credit", async () => {
    const runId = newRun();
    const transport = mockTransport(() => {
      throw new GatewayHttpError(
        429,
        new Headers(),
        { code: "insufficient_quota", metadata: { retryable: false } },
        "HTTP 429",
      );
    });
    await replay(runId, transport);
    const run = runRow(runId);
    expect(run?.status).toBe("failed");
    expect(run?.error).toMatch(/no credit/);
    // Concurrency 4: at most a handful of calls were made before the stop.
    expect(transport.calls).toBeLessThanOrEqual(4);
  });

  it("stops when the run is cancelled and keeps finished replays", async () => {
    const runId = newRun();
    const transport = mockTransport((call) => {
      if (call === 10) db.update(runs).set({ status: "cancelled" }).where(eq(runs.id, runId)).run();
    });
    const slow = Object.assign(
      async (body: Record<string, unknown>, signal: AbortSignal) => {
        await new Promise((r) => setTimeout(r, 2));
        return transport(body, signal);
      },
      {
        get calls() {
          return transport.calls;
        },
      },
    );
    await replay(runId, slow);
    expect(runRow(runId)?.status).toBe("cancelled");
    const done = rows(runId).filter((r) => r.status === "ok").length;
    expect(done).toBeGreaterThan(0);
    const cases = db.select().from(evalCases).all().length;
    expect(done).toBeLessThan(cases * profile.models.length);
    expect(
      db
        .select()
        .from(replays)
        .where(and(eq(replays.runId, runId), eq(replays.status, "error")))
        .all(),
    ).toEqual([]);
  });
});
