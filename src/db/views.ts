/**
 * Read models for the local UI pages. Some of these return log text (example
 * prompts, the case viewer); they feed server-rendered pages only, never the
 * console, an error message or the share link.
 */
import { and, asc, eq, isNotNull, sql } from "drizzle-orm";
import { lastUserMessage } from "@/core/ingest/text";
import type { Db } from "./client";
import { clusters, embeddings, evalCases, logRecords, replays, runs, scores } from "./schema";

export const SNIPPET_CHARS = 160;

export function snippet(text: string, max = SNIPPET_CHARS): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** The first few user prompts of each cluster, shortened. */
export function clusterExamples(db: Db, projectId: string, perCluster = 3): Map<string, string[]> {
  const ids = db
    .select({ id: clusters.id })
    .from(clusters)
    .where(eq(clusters.projectId, projectId))
    .all();
  const out = new Map<string, string[]>();
  for (const { id } of ids) {
    const rows = db
      .select({ request: logRecords.request })
      .from(logRecords)
      .where(and(eq(logRecords.projectId, projectId), eq(logRecords.clusterId, id)))
      .orderBy(asc(logRecords.id))
      .limit(perCluster)
      .all();
    out.set(
      id,
      rows.map((r) => snippet(lastUserMessage(r.request.messages))).filter((s) => s !== ""),
    );
  }
  return out;
}

/** 2D positions of up to `max` records, evenly thinned, with their cluster. */
export function scatterPoints(db: Db, projectId: string, max = 2000) {
  const total =
    db
      .select({ n: sql<number>`count(*)` })
      .from(embeddings)
      .where(and(eq(embeddings.projectId, projectId), isNotNull(embeddings.x)))
      .get()?.n ?? 0;
  const step = Math.max(1, Math.ceil(total / max));
  return db
    .select({ x: embeddings.x, y: embeddings.y, clusterId: logRecords.clusterId })
    .from(embeddings)
    .innerJoin(logRecords, eq(logRecords.id, embeddings.recordId))
    .where(
      and(
        eq(embeddings.projectId, projectId),
        isNotNull(embeddings.x),
        isNotNull(logRecords.clusterId),
        sql`${embeddings.recordId} % ${step} = 0`,
      ),
    )
    .all()
    .flatMap((p) =>
      p.x !== null && p.y !== null && p.clusterId
        ? [{ x: p.x, y: p.y, clusterId: p.clusterId }]
        : [],
    );
}

/** Shortened user prompt of each eval case, by case id. */
export function evalCasePrompts(db: Db, projectId: string): Map<string, string> {
  return new Map(
    db
      .select({ id: evalCases.id, request: logRecords.request })
      .from(evalCases)
      .innerJoin(logRecords, eq(logRecords.id, evalCases.recordId))
      .where(eq(evalCases.projectId, projectId))
      .all()
      .map((r) => [r.id, snippet(lastUserMessage(r.request.messages))]),
  );
}

/** One scored case with the request, both answers and the judge's view, for the case viewer. */
export function getCaseDetail(db: Db, runId: string, scoreId: number) {
  const row = db
    .select({
      score: scores,
      modelId: replays.modelId,
      candidateOutput: replays.output,
      replayStatus: replays.status,
      skipReason: replays.skipReason,
      droppedParams: replays.droppedParams,
      costUsd: replays.costUsd,
      totalMs: replays.totalMs,
      evalCaseId: evalCases.id,
      stratum: evalCases.stratum,
      clusterId: clusters.id,
      clusterLabel: clusters.label,
      request: logRecords.request,
      incumbentModel: logRecords.incumbentModel,
      incumbentOutput: logRecords.incumbentOutput,
      projectId: runs.projectId,
    })
    .from(scores)
    .innerJoin(replays, eq(replays.id, scores.replayId))
    .innerJoin(evalCases, eq(evalCases.id, replays.evalCaseId))
    .innerJoin(clusters, eq(clusters.id, evalCases.clusterId))
    .innerJoin(logRecords, eq(logRecords.id, evalCases.recordId))
    .innerJoin(runs, eq(runs.id, scores.runId))
    .where(and(eq(scores.id, scoreId), eq(scores.runId, runId)))
    .get();
  return row ? { ...row, prompt: snippet(lastUserMessage(row.request.messages)) } : null;
}

export type CaseDetail = NonNullable<ReturnType<typeof getCaseDetail>>;
