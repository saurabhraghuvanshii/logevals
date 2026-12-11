import { and, asc, eq, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { z } from "zod";
import { DEFAULT_SEED } from "@/core/cluster/kmeans";
import { blobToVector } from "@/core/embed/blob";
import { sampleCluster } from "@/core/sample/plan";
import {
  SAMPLE_DEFAULTS,
  STRATA,
  type Candidate,
  type Pick,
  type Stratum,
} from "@/core/sample/types";
import { clusters, embeddings, evalCases, logRecords, projects } from "@/db/schema";
import type { JobHandler } from "../handlers";

export const samplePayloadSchema = z.object({
  projectId: z.string().min(1),
  seed: z.number().int().default(DEFAULT_SEED),
  maxCases: z.number().int().positive().default(SAMPLE_DEFAULTS.maxCases),
});

const userTurns = sql<number>`(select count(*) from json_each(${logRecords.request}, '$.messages') where json_extract(value, '$.role') = 'user')`;
const toolCallCount = sql<number>`json_array_length(${logRecords.incumbentOutput}, '$.toolCalls')`;

/**
 * Builds the eval set. Re-running replaces it, except pinned cases (kept) and
 * excluded cases (kept as exclusions, so those records are not picked again).
 */
export const sampleJob: JobHandler = async (job, ctx) => {
  const payload = samplePayloadSchema.parse(job.payload);
  const { db } = ctx;
  const project = db.select().from(projects).where(eq(projects.id, payload.projectId)).get();
  if (!project) throw new Error(`Project ${payload.projectId} not found`);
  const clusterRows = db
    .select()
    .from(clusters)
    .where(eq(clusters.projectId, project.id))
    .orderBy(asc(clusters.ordinal))
    .all();
  if (clusterRows.length === 0)
    throw new Error(`Project ${project.id} has no clusters; run clustering first`);

  const previous = db.select().from(evalCases).where(eq(evalCases.projectId, project.id)).all();
  const excluded = new Set(previous.filter((c) => c.excluded).map((c) => c.recordId));
  const pinned = previous.filter((c) => c.pinned && !c.excluded);

  const rows: (typeof evalCases.$inferInsert)[] = [];
  let tooSmall = 0;
  for (const [n, cluster] of clusterRows.entries()) {
    if (ctx.signal.aborted) throw new Error("Sample job aborted");
    ctx.setProgress({ stage: "sampling", done: n, total: clusterRows.length });
    const candidates: Candidate[] = db
      .select({
        id: logRecords.id,
        promptTokens: logRecords.promptTokens,
        vector: embeddings.vector,
        queryVector: embeddings.queryVector,
        userTurns,
        toolCallCount,
      })
      .from(logRecords)
      .innerJoin(embeddings, eq(embeddings.recordId, logRecords.id))
      .where(and(eq(logRecords.projectId, project.id), eq(logRecords.clusterId, cluster.id)))
      .orderBy(asc(logRecords.id))
      .all()
      .filter((r) => !excluded.has(r.id))
      .map((r) => ({
        index: r.id,
        vector: blobToVector(r.vector),
        queryVector: r.queryVector ? blobToVector(r.queryVector) : null,
        promptTokens: r.promptTokens,
        userTurns: r.userTurns,
        hasToolCalls: r.toolCallCount > 0,
      }));

    const keptHere = pinned.filter((c) => c.clusterId === cluster.id);
    const kept: Pick[] = keptHere.map((c) => ({ index: c.recordId, stratum: c.stratum }));
    // The seed varies by cluster position so clusters do not share a random stream.
    const sample = sampleCluster(candidates, blobToVector(cluster.centroid), kept, {
      seed: payload.seed + cluster.ordinal,
      maxCases: payload.maxCases,
    });
    if (sample.tooSmall) tooSmall++;
    const keptIds = new Map(keptHere.map((c) => [c.recordId, c.id]));
    sample.picks.forEach((p, rank) => {
      const keptId = keptIds.get(p.index);
      rows.push({
        id: keptId ?? nanoid(12),
        projectId: project.id,
        clusterId: cluster.id,
        recordId: p.index,
        stratum: p.stratum,
        rank,
        pinned: keptId !== undefined,
      });
    });
  }

  db.transaction((tx) => {
    tx.delete(evalCases)
      .where(and(eq(evalCases.projectId, project.id), eq(evalCases.excluded, false)))
      .run();
    for (const row of rows) tx.insert(evalCases).values(row).run();
  });

  const byStratum = Object.fromEntries(
    STRATA.map((s) => [s, rows.filter((r) => r.stratum === s).length]),
  ) as Record<Stratum, number>;
  const summary = {
    stage: "done",
    clusters: clusterRows.length,
    cases: rows.length,
    byStratum,
    tooSmall,
    excluded: excluded.size,
  };
  ctx.setProgress(summary);
  ctx.log.info("sample finished", summary);
};
