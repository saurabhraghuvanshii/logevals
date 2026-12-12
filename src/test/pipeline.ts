import { replayOne } from "@/core/replay/replayOne";
import type { JudgeCall } from "@/core/score/judge";
import type { Db } from "@/db/client";
import { createRun } from "@/db/runs";
import { projects } from "@/db/schema";
import { loadModelProfile } from "@/lib/models";
import { createClusterJob } from "@/worker/jobs/cluster";
import { ingestJob } from "@/worker/jobs/ingest";
import { createReplayJob } from "@/worker/jobs/replay";
import { sampleJob } from "@/worker/jobs/sample";
import { createScoreJob } from "@/worker/jobs/score";
import { fakeEmbedder } from "./fakeEmbedder";
import { testContext } from "./db";
import { mockTransport } from "./mockTransport";

export function fakeJob(type: string, payload: unknown) {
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

/** Runs ingest, cluster, sample, replay and score on a fixture with the mock models. */
export async function runMockPipeline(
  db: Db,
  opts: { projectId?: string; file?: string; maxCases?: number } = {},
): Promise<{ projectId: string; runId: string }> {
  const projectId = opts.projectId ?? "p1";
  const profile = loadModelProfile("mock");
  db.insert(projects).values({ id: projectId, name: "test" }).run();
  await ingestJob(
    fakeJob("ingest", { projectId, filePath: opts.file ?? "fixtures/logs/four-groups.jsonl" }),
    testContext(db),
  );
  const embedder = fakeEmbedder();
  await createClusterJob(() => ({
    embeddingModel: embedder.model,
    loadEmbedder: async () => embedder,
    complete: async () => '{"label": "Task", "description": "A task."}',
  }))(fakeJob("cluster", { projectId }), testContext(db));
  await sampleJob(fakeJob("sample", { projectId, maxCases: opts.maxCases ?? 10 }), testContext(db));
  const runId = createRun(db, {
    projectId,
    profile: "mock",
    qualityBar: 0.92,
    rerunIncumbent: true,
    estimateUsd: 0,
    pricesAsOf: profile.catalog.syncedAt,
    models: profile.models,
  });
  const transport = mockTransport();
  await createReplayJob(() => ({ transport, concurrency: 4, minRetryMs: 1, cancelPollMs: 5 }))(
    fakeJob("replay", { runId }),
    testContext(db),
  );
  const judgeModel = {
    id: "mock/judge",
    supportsTools: false,
    supportsJsonMode: false,
    inputPricePerMTok: 0.5,
    outputPricePerMTok: 2,
  };
  const judge: JudgeCall = async (messages, signal) => {
    const r = await replayOne(transport, { messages, temperature: 0 }, judgeModel, {
      timeoutMs: 5000,
      signal,
      minRetryMs: 1,
    });
    return { text: r.output.content ?? "", costUsd: r.costUsd, catalogCostUsd: r.catalogCostUsd };
  };
  await createScoreJob(() => ({
    judge,
    judgeModel: "mock/judge",
    concurrency: 4,
    cancelPollMs: 5,
  }))(fakeJob("score", { runId }), testContext(db));
  return { projectId, runId };
}
