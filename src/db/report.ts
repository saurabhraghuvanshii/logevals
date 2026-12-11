import { and, eq, isNotNull } from "drizzle-orm";
import { blobToVector } from "@/core/embed/blob";
import { systemPrompt } from "@/core/ingest/text";
import type { RouterCluster } from "@/core/export/routing";
import type { KeyLimits } from "@/core/recommend/capacity";
import type { ReportInputs } from "@/core/recommend/report";
import type { Db } from "./client";
import { clusters, evalCases, logRecords, replays, runCandidates, runs, scores } from "./schema";
import { getRunScores } from "./scores";

/** Everything `buildReport` needs for one run, read from stored data. Null if the run is missing. */
export function loadReportInputs(db: Db, runId: string, limits: KeyLimits): ReportInputs | null {
  const run = db.select().from(runs).where(eq(runs.id, runId)).get();
  const stats = getRunScores(db, runId);
  if (!run || !stats) return null;
  const models = db
    .select({
      id: runCandidates.modelId,
      label: runCandidates.label,
      role: runCandidates.role,
      inputPricePerMTok: runCandidates.inputPricePerMTok,
      outputPricePerMTok: runCandidates.outputPricePerMTok,
    })
    .from(runCandidates)
    .where(eq(runCandidates.runId, runId))
    .all();
  const clusterRows = db
    .select({
      id: clusters.id,
      label: clusters.label,
      taskKind: clusters.taskKind,
      size: clusters.size,
      trafficShare: clusters.trafficShare,
    })
    .from(clusters)
    .where(eq(clusters.projectId, run.projectId))
    .orderBy(clusters.ordinal)
    .all();
  const replayRows = db
    .select({
      clusterId: evalCases.clusterId,
      caseId: replays.evalCaseId,
      modelId: replays.modelId,
      status: replays.status,
      costUsd: replays.costUsd,
      ttftMs: replays.ttftMs,
      totalMs: replays.totalMs,
      droppedParams: replays.droppedParams,
    })
    .from(replays)
    .innerJoin(evalCases, eq(evalCases.id, replays.evalCaseId))
    .where(eq(replays.runId, runId))
    .all();
  const logs = db
    .select({
      clusterId: logRecords.clusterId,
      ts: logRecords.ts,
      promptTokens: logRecords.promptTokens,
      completionTokens: logRecords.completionTokens,
    })
    .from(logRecords)
    .where(eq(logRecords.projectId, run.projectId))
    .all();
  const caseTokens = new Map(
    db
      .select({
        id: evalCases.id,
        promptTokens: logRecords.promptTokens,
        completionTokens: logRecords.completionTokens,
      })
      .from(evalCases)
      .innerJoin(logRecords, eq(logRecords.id, evalCases.recordId))
      .where(eq(evalCases.projectId, run.projectId))
      .all()
      .map((r) => [r.id, { promptTokens: r.promptTokens, completionTokens: r.completionTokens }]),
  );
  const judgeModels = db
    .selectDistinct({ model: scores.judgeModel })
    .from(scores)
    .where(and(eq(scores.runId, runId), isNotNull(scores.judgeModel)))
    .all()
    .flatMap((r) => (r.model ? [r.model] : []));
  return {
    run: {
      id: run.id,
      profile: run.profile,
      qualityBar: run.qualityBar,
      pricesAsOf: run.pricesAsOf,
      rerunIncumbent: run.rerunIncumbent,
    },
    models,
    clusters: clusterRows,
    quality: stats.groups,
    replays: replayRows,
    logs,
    caseTokens,
    judge: { models: judgeModels, calls: stats.judge.calls, costUsd: stats.judge.costUsd },
    limits,
  };
}

/** Distinct system prompts and the centroid of each cluster, for the router snippet. */
export function loadRouterClusters(db: Db, projectId: string): RouterCluster[] {
  const rows = db
    .select({ id: clusters.id, label: clusters.label, centroid: clusters.centroid })
    .from(clusters)
    .where(eq(clusters.projectId, projectId))
    .orderBy(clusters.ordinal)
    .all();
  // Count each system prompt per cluster; a prompt belongs to the cluster where it is most common.
  const counts = new Map<string, Map<string, number>>();
  for (const r of db
    .select({ clusterId: logRecords.clusterId, request: logRecords.request })
    .from(logRecords)
    .where(and(eq(logRecords.projectId, projectId), isNotNull(logRecords.clusterId)))
    .all()) {
    if (!r.clusterId) continue;
    const prompt = systemPrompt(r.request.messages).trim();
    const perCluster = counts.get(prompt) ?? new Map<string, number>();
    perCluster.set(r.clusterId, (perCluster.get(r.clusterId) ?? 0) + 1);
    counts.set(prompt, perCluster);
  }
  const prompts = new Map<string, string[]>();
  for (const [prompt, perCluster] of counts) {
    const [owner] =
      [...perCluster].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))[0] ?? [];
    if (owner) prompts.set(owner, [...(prompts.get(owner) ?? []), prompt]);
  }
  return rows.map((c) => ({
    label: c.label,
    systemPrompts: prompts.get(c.id) ?? [],
    centroid: Array.from(blobToVector(c.centroid)),
  }));
}

export function runProjectId(db: Db, runId: string): string | null {
  return db.select({ p: runs.projectId }).from(runs).where(eq(runs.id, runId)).get()?.p ?? null;
}
