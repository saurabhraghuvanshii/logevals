import { and, asc, eq, inArray } from "drizzle-orm";
import pLimit from "p-limit";
import { z } from "zod";
import { replayOne, REPLAY_DEFAULTS } from "@/core/replay/replayOne";
import { skipReason } from "@/core/replay/request";
import { ReplayError, type ChatTransport, type ReplayErrorKind } from "@/core/replay/types";
import type { Db } from "@/db/client";
import { evalCases, logRecords, replays, runCandidates, runs } from "@/db/schema";
import type { JobHandler } from "../handlers";

export const replayPayloadSchema = z.object({ runId: z.string().min(1) });

export type ReplayDeps = {
  transport: ChatTransport;
  concurrency: number;
  timeoutMs?: number;
  retries?: number;
  minRetryMs?: number;
  /** How often the job checks whether the run was cancelled. */
  cancelPollMs?: number;
};

/** Errors that will hit every remaining call too: stop the run instead of burning through it. */
const FATAL: ReadonlySet<ReplayErrorKind> = new Set(["insufficient_quota", "auth"]);

export class RunStoppedError extends Error {
  override readonly name = "RunStoppedError";
}

const PROGRESS_EVERY_MS = 500;

function setRun(db: Db, runId: string, patch: Partial<typeof runs.$inferInsert>) {
  db.update(runs).set(patch).where(eq(runs.id, runId)).run();
}

/**
 * Replays every eval case on every model of a run. Resumable: replays already
 * `ok` or `skipped` are not sent again; errors are retried on the next run of the job.
 */
export function createReplayJob(resolveDeps: () => ReplayDeps): JobHandler {
  return async (job, ctx) => {
    const { runId } = replayPayloadSchema.parse(job.payload);
    const { db, log } = ctx;
    const run = db.select().from(runs).where(eq(runs.id, runId)).get();
    if (!run) throw new Error(`Run ${runId} not found`);
    if (run.status === "cancelled") {
      log.info("run was cancelled before it started", { runId });
      return;
    }
    const deps = resolveDeps();
    setRun(db, runId, { status: "running", startedAt: run.startedAt ?? new Date(), error: null });

    const models = db
      .select()
      .from(runCandidates)
      .where(eq(runCandidates.runId, runId))
      .all()
      .map((m) => ({
        id: m.modelId,
        supportsTools: m.supportsTools,
        supportsJsonMode: m.supportsJsonMode,
        inputPricePerMTok: m.inputPricePerMTok,
        outputPricePerMTok: m.outputPricePerMTok,
      }));
    const cases = db
      .select({ id: evalCases.id, request: logRecords.request })
      .from(evalCases)
      .innerJoin(logRecords, eq(logRecords.id, evalCases.recordId))
      .where(and(eq(evalCases.projectId, run.projectId), eq(evalCases.excluded, false)))
      .orderBy(asc(evalCases.clusterId), asc(evalCases.rank))
      .all();
    const finished = new Set(
      db
        .select({ caseId: replays.evalCaseId, modelId: replays.modelId })
        .from(replays)
        .where(and(eq(replays.runId, runId), inArray(replays.status, ["ok", "skipped"])))
        .all()
        .map((r) => `${r.caseId}|${r.modelId}`),
    );

    const total = cases.length * models.length;
    const counts = { ok: 0, skipped: 0, error: 0, resumed: finished.size };
    const errorsByKind: Partial<Record<ReplayErrorKind, number>> = {};
    let lastReport = 0;
    const report = (force = false) => {
      if (!force && Date.now() - lastReport < PROGRESS_EVERY_MS) return;
      lastReport = Date.now();
      const done = counts.resumed + counts.ok + counts.skipped + counts.error;
      ctx.setProgress({ stage: "replay", done, total, ...counts, errorsByKind });
    };

    const save = (values: Omit<typeof replays.$inferInsert, "runId">) => {
      const row = { ...values, runId };
      db.insert(replays)
        .values(row)
        .onConflictDoUpdate({
          target: [replays.runId, replays.evalCaseId, replays.modelId],
          set: row,
        })
        .run();
    };

    // One controller stops all in-flight calls: worker shutdown, cancel, or a fatal error.
    const stop = new AbortController();
    let stopReason: "shutdown" | "cancelled" | ReplayErrorKind | null = null;
    const halt = (reason: NonNullable<typeof stopReason>) => {
      if (stopReason) return;
      stopReason = reason;
      stop.abort();
    };
    const onShutdown = () => halt("shutdown");
    ctx.signal.addEventListener("abort", onShutdown);
    if (ctx.signal.aborted) halt("shutdown");
    const cancelWatch = setInterval(() => {
      const status = db.select({ s: runs.status }).from(runs).where(eq(runs.id, runId)).get()?.s;
      if (status === "cancelled") halt("cancelled");
    }, deps.cancelPollMs ?? 1000);

    const limit = pLimit(deps.concurrency);
    const tasks: Promise<void>[] = [];
    for (const c of cases) {
      for (const m of models) {
        if (finished.has(`${c.id}|${m.id}`)) continue;
        const skip = skipReason(c.request, m);
        if (skip) {
          save({ evalCaseId: c.id, modelId: m.id, status: "skipped", skipReason: skip });
          counts.skipped++;
          continue;
        }
        tasks.push(
          limit(async () => {
            if (stop.signal.aborted) return;
            try {
              const r = await replayOne(deps.transport, c.request, m, {
                timeoutMs: deps.timeoutMs ?? REPLAY_DEFAULTS.timeoutMs,
                signal: stop.signal,
                ...(deps.retries === undefined ? {} : { retries: deps.retries }),
                ...(deps.minRetryMs === undefined ? {} : { minRetryMs: deps.minRetryMs }),
              });
              save({
                evalCaseId: c.id,
                modelId: m.id,
                status: "ok",
                output: r.output,
                finishReason: r.finishReason,
                ttftMs: r.ttftMs,
                totalMs: r.totalMs,
                promptTokens: r.usage?.promptTokens ?? null,
                completionTokens: r.usage?.completionTokens ?? null,
                costUsd: r.costUsd,
                catalogCostUsd: r.catalogCostUsd,
                costMismatch: r.costMismatch,
                attempts: r.attempts,
                retries: r.retries,
                droppedParams: r.droppedParams,
                errorKind: null,
                errorMessage: null,
                skipReason: null,
              });
              counts.ok++;
            } catch (err) {
              if (!(err instanceof ReplayError)) throw err;
              // An aborted call is unfinished work, not a result: leave it for the resume.
              if (err.kind === "aborted") return;
              save({
                evalCaseId: c.id,
                modelId: m.id,
                status: "error",
                retries: err.retries,
                errorKind: err.kind,
                errorMessage: err.message.slice(0, 300),
              });
              counts.error++;
              errorsByKind[err.kind] = (errorsByKind[err.kind] ?? 0) + 1;
              if (FATAL.has(err.kind)) halt(err.kind);
            } finally {
              report();
            }
          }),
        );
      }
    }

    try {
      await Promise.all(tasks);
    } finally {
      clearInterval(cancelWatch);
      ctx.signal.removeEventListener("abort", onShutdown);
      report(true);
    }

    const summary = { runId, total, ...counts, errorsByKind };
    if (stopReason === "shutdown")
      throw new RunStoppedError("Worker stopped; the run resumes on restart");
    if (stopReason === "cancelled") {
      setRun(db, runId, { finishedAt: new Date() });
      log.info("run cancelled", summary);
      return;
    }
    if (stopReason) {
      const error =
        stopReason === "insufficient_quota"
          ? "Stopped: the gateway reports no credit or quota left (HTTP 429 insufficient_quota)."
          : "Stopped: the gateway rejected the API key.";
      setRun(db, runId, { status: "failed", error, finishedAt: new Date() });
      log.warn("run stopped", { ...summary, reason: stopReason });
      return;
    }
    setRun(db, runId, { status: "done", finishedAt: new Date() });
    log.info("replay finished", summary);
  };
}
