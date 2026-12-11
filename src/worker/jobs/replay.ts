import { and, asc, eq, inArray } from "drizzle-orm";
import pLimit from "p-limit";
import { z } from "zod";
import { replayOne, REPLAY_DEFAULTS } from "@/core/replay/replayOne";
import { skipReason } from "@/core/replay/request";
import { ReplayError, type ChatTransport, type ReplayErrorKind } from "@/core/replay/types";
import { evalCases, logRecords, replays, runCandidates, runs } from "@/db/schema";
import type { JobHandler } from "../handlers";
import { enqueueJob } from "../queue";
import { FATAL, setRun, settleStoppedRun, watchRun } from "./runControl";

export { RunStoppedError } from "./runControl";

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

const PROGRESS_EVERY_MS = 500;

/**
 * Replays every eval case on every model of a run. Resumable: replays already
 * `ok` or `skipped` are not sent again; errors are retried on the next run of the job.
 * When every call has been made it queues the `score` job; the run stays `running`.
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

    const control = watchRun(db, runId, ctx.signal, deps.cancelPollMs ?? 1000);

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
            if (control.signal.aborted) return;
            try {
              const r = await replayOne(deps.transport, c.request, m, {
                timeoutMs: deps.timeoutMs ?? REPLAY_DEFAULTS.timeoutMs,
                signal: control.signal,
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
              if (FATAL.has(err.kind)) control.halt(err.kind);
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
      control.dispose();
      report(true);
    }

    const summary = { runId, total, ...counts, errorsByKind };
    const reason = control.reason();
    if (settleStoppedRun(db, log, { runId, reason, source: "gateway", summary })) return;
    const scoreJobId = enqueueJob(db, "score", { runId });
    setRun(db, runId, { jobId: scoreJobId });
    log.info("replay finished; scoring queued", { ...summary, scoreJobId });
  };
}
