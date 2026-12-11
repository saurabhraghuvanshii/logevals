import { and, eq, inArray } from "drizzle-orm";
import { summarizeScores, type ScoredCase } from "@/core/score/stats";
import type { Verdict } from "@/core/score/types";
import type { Db } from "./client";
import { clusters, evalCases, replays, runCandidates, runs, scores } from "./schema";

export class ScoreNotFoundError extends Error {
  override readonly name = "ScoreNotFoundError";
  constructor(readonly scoreId: number) {
    super(`Score ${scoreId} not found`);
  }
}

/**
 * Per (cluster, model) rates with intervals, plus judge cost and what is still
 * unscored. A reviewer's override replaces the original verdict in every number.
 */
export function getRunScores(db: Db, runId: string) {
  const run = db.select().from(runs).where(eq(runs.id, runId)).get();
  if (!run) return null;
  const candidates = db
    .select({ modelId: runCandidates.modelId, label: runCandidates.label })
    .from(runCandidates)
    .where(and(eq(runCandidates.runId, runId), eq(runCandidates.role, "candidate")))
    .all();
  const rows = db
    .select({
      clusterId: evalCases.clusterId,
      stratum: evalCases.stratum,
      modelId: replays.modelId,
      replayStatus: replays.status,
      verdict: scores.verdict,
      overrideVerdict: scores.overrideVerdict,
      method: scores.method,
      hardChecks: scores.hardChecks,
      judgeCalls: scores.judgeCalls,
      judgeCostUsd: scores.judgeCostUsd,
      judgeCatalogCostUsd: scores.judgeCatalogCostUsd,
      judgeError: scores.judgeError,
    })
    .from(replays)
    .innerJoin(evalCases, eq(evalCases.id, replays.evalCaseId))
    .leftJoin(scores, eq(scores.replayId, replays.id))
    .where(
      and(
        eq(replays.runId, runId),
        inArray(
          replays.modelId,
          candidates.map((c) => c.modelId),
        ),
      ),
    )
    .all();

  const scored: ScoredCase[] = [];
  const unscored = { replayErrors: 0, judgeErrors: 0, pending: 0 };
  const byMethod: Record<string, number> = {};
  const judge = { calls: 0, costUsd: 0, catalogCostUsd: 0, callsWithoutCost: 0 };
  for (const r of rows) {
    judge.calls += r.judgeCalls ?? 0;
    if (r.judgeCalls) {
      if (r.judgeCostUsd === null) judge.callsWithoutCost += r.judgeCalls;
      else judge.costUsd += r.judgeCostUsd;
      judge.catalogCostUsd += r.judgeCatalogCostUsd ?? 0;
    }
    const verdict: Verdict | null = r.overrideVerdict ?? r.verdict;
    if (!verdict) {
      if (r.replayStatus === "error") unscored.replayErrors++;
      else if (r.judgeError) unscored.judgeErrors++;
      else unscored.pending++;
      continue;
    }
    const method = r.overrideVerdict ? "override" : (r.method ?? "unknown");
    byMethod[method] = (byMethod[method] ?? 0) + 1;
    scored.push({
      clusterId: r.clusterId,
      modelId: r.modelId,
      stratum: r.stratum,
      verdict,
      overridden: r.overrideVerdict !== null,
      failedChecks: (r.hardChecks ?? []).filter((c) => !c.passed).map((c) => c.name),
    });
  }
  const labels = new Map(
    db
      .select({ id: clusters.id, label: clusters.label })
      .from(clusters)
      .where(eq(clusters.projectId, run.projectId))
      .all()
      .map((c) => [c.id, c.label]),
  );
  return {
    runId,
    status: run.status,
    profile: run.profile,
    qualityBar: run.qualityBar,
    candidates,
    groups: summarizeScores(scored).map((g) => ({
      ...g,
      clusterLabel: labels.get(g.clusterId) ?? null,
    })),
    byMethod,
    unscored,
    judge,
  };
}

/** Scored cases of a run for review, without log text. */
export function listScores(
  db: Db,
  runId: string,
  filter: { clusterId?: string; modelId?: string } = {},
) {
  return db
    .select({
      id: scores.id,
      replayId: scores.replayId,
      evalCaseId: replays.evalCaseId,
      clusterId: evalCases.clusterId,
      stratum: evalCases.stratum,
      modelId: replays.modelId,
      verdict: scores.verdict,
      method: scores.method,
      hardChecks: scores.hardChecks,
      reasoning: scores.reasoning,
      judgeVotes: scores.judgeVotes,
      judgeError: scores.judgeError,
      overrideVerdict: scores.overrideVerdict,
      overrideNote: scores.overrideNote,
      overriddenAt: scores.overriddenAt,
    })
    .from(scores)
    .innerJoin(replays, eq(replays.id, scores.replayId))
    .innerJoin(evalCases, eq(evalCases.id, replays.evalCaseId))
    .where(
      and(
        eq(scores.runId, runId),
        filter.clusterId ? eq(evalCases.clusterId, filter.clusterId) : undefined,
        filter.modelId ? eq(replays.modelId, filter.modelId) : undefined,
      ),
    )
    .orderBy(evalCases.clusterId, replays.modelId, scores.id)
    .all();
}

/** Sets or (with `verdict: null`) clears a reviewer's verdict. The judge's verdict is kept. */
export function overrideScore(
  db: Db,
  scoreId: number,
  override: { verdict: Verdict | null; note?: string | undefined },
) {
  const updated = db
    .update(scores)
    .set(
      override.verdict === null
        ? { overrideVerdict: null, overrideNote: null, overriddenAt: null }
        : {
            overrideVerdict: override.verdict,
            overrideNote: override.note ?? null,
            overriddenAt: new Date(),
          },
    )
    .where(eq(scores.id, scoreId))
    .returning({
      id: scores.id,
      verdict: scores.verdict,
      overrideVerdict: scores.overrideVerdict,
      overrideNote: scores.overrideNote,
      overriddenAt: scores.overriddenAt,
    })
    .get();
  if (!updated) throw new ScoreNotFoundError(scoreId);
  return updated;
}

/**
 * Marks a finished or failed run as running again so its scoring can be re-queued
 * (e.g. after judge errors). Returns false if the run is busy or missing.
 */
export function reopenRunForScoring(db: Db, runId: string): boolean {
  return (
    db
      .update(runs)
      .set({ status: "running", error: null, finishedAt: null })
      .where(and(eq(runs.id, runId), inArray(runs.status, ["done", "failed"])))
      .run().changes > 0
  );
}
