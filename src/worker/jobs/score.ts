import { and, eq, inArray, isNull, or } from "drizzle-orm";
import pLimit from "p-limit";
import { z } from "zod";
import { ReplayError, type ReplayErrorKind } from "@/core/replay/types";
import { decideWithoutJudge } from "@/core/score/hardChecks";
import { judgePair, type JudgeCall } from "@/core/score/judge";
import type { ScoreMethod } from "@/core/score/types";
import { evalCases, logRecords, replays, runCandidates, runs, scores } from "@/db/schema";
import type { JobHandler } from "../handlers";
import { FATAL, setRun, settleStoppedRun, watchRun } from "./runControl";

export const scorePayloadSchema = z.object({ runId: z.string().min(1) });

export type ScoreDeps = {
  judge: JudgeCall;
  judgeModel: string;
  concurrency: number;
  cancelPollMs?: number;
};

const PROGRESS_EVERY_MS = 500;

/**
 * Scores every candidate replay of a run against the incumbent's logged answer:
 * hard checks first, then the pairwise judge for what they cannot decide.
 * Resumable: replays that already have a verdict are not scored again, and
 * reviewer overrides are never touched. Marks the run `done` at the end.
 */
export function createScoreJob(resolveDeps: () => ScoreDeps): JobHandler {
  return async (job, ctx) => {
    const { runId } = scorePayloadSchema.parse(job.payload);
    const { db, log } = ctx;
    const run = db.select().from(runs).where(eq(runs.id, runId)).get();
    if (!run) throw new Error(`Run ${runId} not found`);
    if (run.status === "cancelled") {
      log.info("run was cancelled before scoring", { runId });
      return;
    }
    const deps = resolveDeps();
    const candidates = db
      .select({ modelId: runCandidates.modelId })
      .from(runCandidates)
      .where(and(eq(runCandidates.runId, runId), eq(runCandidates.role, "candidate")))
      .all()
      .map((c) => c.modelId);
    if (candidates.includes(deps.judgeModel)) {
      setRun(db, runId, {
        status: "failed",
        error: `The judge model ${deps.judgeModel} is also a candidate. Set JUDGE_MODEL to another model.`,
        finishedAt: new Date(),
      });
      log.warn("judge model is a candidate", { runId, judgeModel: deps.judgeModel });
      return;
    }
    setRun(db, runId, { status: "running", error: null });

    // Candidate replays with a result and no verdict yet (never scored, or the judge failed).
    const rows = db
      .select({
        replayId: replays.id,
        status: replays.status,
        output: replays.output,
        skipReason: replays.skipReason,
        taskKind: logRecords.taskKind,
        request: logRecords.request,
        incumbent: logRecords.incumbentOutput,
      })
      .from(replays)
      .innerJoin(evalCases, eq(evalCases.id, replays.evalCaseId))
      .innerJoin(logRecords, eq(logRecords.id, evalCases.recordId))
      .leftJoin(scores, eq(scores.replayId, replays.id))
      .where(
        and(
          eq(replays.runId, runId),
          inArray(replays.modelId, candidates.length > 0 ? candidates : [""]),
          inArray(replays.status, ["ok", "skipped"]),
          or(isNull(scores.id), isNull(scores.verdict)),
        ),
      )
      .all();

    const save = (values: Omit<typeof scores.$inferInsert, "runId">) => {
      const row = { ...values, runId };
      // Override columns are not in `row`, so a re-score keeps a reviewer's verdict.
      db.insert(scores).values(row).onConflictDoUpdate({ target: scores.replayId, set: row }).run();
    };

    const total = rows.length;
    const byMethod: Partial<Record<ScoreMethod, number>> = {};
    const errorsByKind: Partial<Record<ReplayErrorKind | "invalid_output", number>> = {};
    const judge = { calls: 0, costUsd: 0, unknownCost: 0 };
    let done = 0;
    let lastReport = 0;
    const report = (force = false) => {
      if (!force && Date.now() - lastReport < PROGRESS_EVERY_MS) return;
      lastReport = Date.now();
      ctx.setProgress({ stage: "score", done, total, byMethod, errorsByKind, judge });
    };
    const decided = (method: ScoreMethod) => {
      byMethod[method] = (byMethod[method] ?? 0) + 1;
      done++;
      report();
    };

    const control = watchRun(db, runId, ctx.signal, deps.cancelPollMs ?? 1000);
    const limit = pLimit(deps.concurrency);
    const tasks: Promise<void>[] = [];
    for (const r of rows) {
      if (r.status === "skipped" || !r.output) {
        // The model could not run the request as logged: it cannot replace the incumbent here.
        save({
          replayId: r.replayId,
          hardChecks: [{ name: "replayable", passed: false, detail: r.skipReason ?? "no output" }],
          hardChecksPassed: false,
          verdict: "worse",
          method: "unsupported",
        });
        decided("unsupported");
        continue;
      }
      const input = {
        taskKind: r.taskKind,
        request: r.request,
        incumbent: r.incumbent,
        candidate: r.output,
      };
      const decision = decideWithoutJudge(input);
      const hardChecksPassed = decision.checks.every((c) => c.passed);
      if (decision.verdict && decision.method) {
        save({
          replayId: r.replayId,
          hardChecks: decision.checks,
          hardChecksPassed,
          verdict: decision.verdict,
          method: decision.method,
        });
        decided(decision.method);
        continue;
      }
      const output = r.output;
      tasks.push(
        limit(async () => {
          if (control.signal.aborted) return;
          try {
            const result = await judgePair(deps.judge, {
              ...input,
              candidate: output,
              seed: `${runId}|${r.replayId}`,
              signal: control.signal,
            });
            judge.calls += result.calls;
            if (result.costUsd === null) judge.unknownCost += result.calls;
            else judge.costUsd += result.costUsd;
            save({
              replayId: r.replayId,
              hardChecks: decision.checks,
              hardChecksPassed,
              verdict: result.verdict,
              method: result.verdict ? "judge" : null,
              reasoning: result.reason || null,
              judgeModel: deps.judgeModel,
              judgeVotes: result.votes,
              judgeCalls: result.calls,
              judgeCostUsd: result.costUsd,
              judgeCatalogCostUsd: result.catalogCostUsd,
              judgeError: result.invalidOutput ? "invalid_output" : null,
            });
            if (result.verdict) decided("judge");
            else {
              errorsByKind.invalid_output = (errorsByKind.invalid_output ?? 0) + 1;
              done++;
            }
          } catch (err) {
            if (!(err instanceof ReplayError)) throw err;
            if (err.kind === "aborted") return;
            save({
              replayId: r.replayId,
              hardChecks: decision.checks,
              hardChecksPassed,
              verdict: null,
              method: null,
              judgeModel: deps.judgeModel,
              judgeError: err.kind,
            });
            errorsByKind[err.kind] = (errorsByKind[err.kind] ?? 0) + 1;
            done++;
            if (FATAL.has(err.kind)) control.halt(err.kind);
          } finally {
            report();
          }
        }),
      );
    }

    try {
      await Promise.all(tasks);
    } finally {
      control.dispose();
      report(true);
    }

    const summary = { runId, total, byMethod, errorsByKind, judgeCalls: judge.calls };
    const reason = control.reason();
    if (settleStoppedRun(db, log, { runId, reason, source: "judge", summary })) return;
    setRun(db, runId, { status: "done", finishedAt: new Date() });
    log.info("scoring finished", summary);
  };
}
