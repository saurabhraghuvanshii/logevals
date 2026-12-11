import { and, desc, eq, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import { summarizeReplays } from "@/core/replay/summary";
import type { ResolvedModel } from "@/core/models/resolve";
import type { Db } from "./client";
import { evalCases, jobs, logRecords, replays, runCandidates, runs } from "./schema";

/** Non-excluded eval cases with what the cost estimate needs. */
export function estimateInputs(db: Db, projectId: string) {
  return db
    .select({
      request: logRecords.request,
      promptTokens: logRecords.promptTokens,
      completionTokens: logRecords.completionTokens,
    })
    .from(evalCases)
    .innerJoin(logRecords, eq(logRecords.id, evalCases.recordId))
    .where(and(eq(evalCases.projectId, projectId), eq(evalCases.excluded, false)))
    .all();
}

/** Creates a run and its model list, with prices frozen as they are now. */
export function createRun(
  db: Db,
  args: {
    projectId: string;
    profile: "real" | "mock" | "direct";
    qualityBar: number;
    rerunIncumbent: boolean;
    estimateUsd: number;
    pricesAsOf: string;
    models: readonly ResolvedModel[];
  },
): string {
  const id = nanoid(12);
  db.transaction((tx) => {
    tx.insert(runs)
      .values({
        id,
        projectId: args.projectId,
        profile: args.profile,
        qualityBar: args.qualityBar,
        rerunIncumbent: args.rerunIncumbent,
        estimateUsd: args.estimateUsd,
        pricesAsOf: args.pricesAsOf,
      })
      .run();
    for (const m of args.models) {
      tx.insert(runCandidates)
        .values({
          runId: id,
          modelId: m.id,
          label: m.label,
          role: m.role,
          supportsTools: m.supportsTools,
          supportsJsonMode: m.supportsJsonMode,
          inputPricePerMTok: m.inputPricePerMTok,
          outputPricePerMTok: m.outputPricePerMTok,
        })
        .run();
    }
  });
  return id;
}

export function listRuns(db: Db, projectId: string) {
  return db
    .select({
      id: runs.id,
      status: runs.status,
      profile: runs.profile,
      qualityBar: runs.qualityBar,
      estimateUsd: runs.estimateUsd,
      createdAt: runs.createdAt,
      finishedAt: runs.finishedAt,
    })
    .from(runs)
    .where(eq(runs.projectId, projectId))
    .orderBy(desc(runs.createdAt))
    .all();
}

/** Run, its models, a per-model summary and the job's live progress. No log content. */
export function getRunStatus(db: Db, runId: string) {
  const run = db.select().from(runs).where(eq(runs.id, runId)).get();
  if (!run) return null;
  const models = db
    .select({
      modelId: runCandidates.modelId,
      label: runCandidates.label,
      role: runCandidates.role,
      inputPricePerMTok: runCandidates.inputPricePerMTok,
      outputPricePerMTok: runCandidates.outputPricePerMTok,
    })
    .from(runCandidates)
    .where(eq(runCandidates.runId, runId))
    .all();
  const rows = db
    .select({
      modelId: replays.modelId,
      status: replays.status,
      ttftMs: replays.ttftMs,
      totalMs: replays.totalMs,
      costUsd: replays.costUsd,
      catalogCostUsd: replays.catalogCostUsd,
      costMismatch: replays.costMismatch,
      retries: replays.retries,
      attempts: replays.attempts,
      droppedParams: replays.droppedParams,
      errorKind: replays.errorKind,
      skipReason: replays.skipReason,
    })
    .from(replays)
    .where(eq(replays.runId, runId))
    .all();
  const job = run.jobId
    ? db
        .select({ status: jobs.status, progress: jobs.progress })
        .from(jobs)
        .where(eq(jobs.id, run.jobId))
        .get()
    : undefined;
  return {
    run,
    models,
    summary: summarizeReplays(
      rows,
      models.map((m) => m.modelId),
    ),
    job: job ?? null,
  };
}

/** Marks a queued or running run cancelled. Returns false if it had already ended. */
export function cancelRun(db: Db, runId: string): boolean {
  return (
    db
      .update(runs)
      .set({ status: "cancelled" })
      .where(and(eq(runs.id, runId), inArray(runs.status, ["queued", "running"])))
      .run().changes > 0
  );
}
