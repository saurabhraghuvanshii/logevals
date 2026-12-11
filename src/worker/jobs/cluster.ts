import { and, asc, count, eq, gt, isNull, ne, or } from "drizzle-orm";
import { nanoid } from "nanoid";
import { z } from "zod";
import { DEFAULT_SEED } from "@/core/cluster/kmeans";
import { LABEL_EXAMPLES, labelCluster, type ChatComplete } from "@/core/cluster/label";
import { pca2d, projectPoint } from "@/core/cluster/pca";
import {
  clusterPoints,
  countTaskKinds,
  majorityTaskKind,
  nearestToCentroid,
} from "@/core/cluster/select";
import { blobToVector, vectorToBlob } from "@/core/embed/blob";
import { combineVectors, embedUnique, type Embedder } from "@/core/embed/embedder";
import { buildEmbedTexts } from "@/core/embed/text";
import { lastUserMessage, systemPrompt } from "@/core/ingest/text";
import type { IncumbentOutput } from "@/core/ingest/types";
import type { Db } from "@/db/client";
import { clusters, embeddings, logRecords, projects } from "@/db/schema";
import type { JobHandler } from "../handlers";

export const clusterPayloadSchema = z.object({
  projectId: z.string().min(1),
  seed: z.number().int().default(DEFAULT_SEED),
});

export type ClusterDeps = {
  embeddingModel: string;
  loadEmbedder: () => Promise<Embedder>;
  complete: ChatComplete;
};

const PAGE_SIZE = 2000;

/** Embeds records that have no vector for `model` yet. Returns how many were embedded. */
async function embedMissing(
  db: Db,
  projectId: string,
  deps: ClusterDeps,
  report: (done: number, total: number) => void,
  signal: AbortSignal,
): Promise<number> {
  const missing = and(
    eq(logRecords.projectId, projectId),
    or(
      isNull(embeddings.recordId),
      ne(embeddings.model, deps.embeddingModel),
      isNull(embeddings.queryVector),
    ),
  );
  const total =
    db
      .select({ n: count() })
      .from(logRecords)
      .leftJoin(embeddings, eq(embeddings.recordId, logRecords.id))
      .where(missing)
      .get()?.n ?? 0;
  if (total === 0) return 0;

  const embedder = await deps.loadEmbedder();
  const contextVectors = new Map<string, Float32Array>();
  let done = 0;
  let lastId = 0;
  report(0, total);
  for (;;) {
    if (signal.aborted) throw new Error("Cluster job aborted");
    const rows = db
      .select({ id: logRecords.id, request: logRecords.request })
      .from(logRecords)
      .leftJoin(embeddings, eq(embeddings.recordId, logRecords.id))
      .where(and(missing, gt(logRecords.id, lastId)))
      .orderBy(asc(logRecords.id))
      .limit(PAGE_SIZE)
      .all();
    if (rows.length === 0) break;
    lastId = rows.at(-1)?.id ?? lastId;

    const texts = rows.map((r) => buildEmbedTexts(r.request));
    // System prompts repeat across records, so each distinct one is embedded once per job.
    const newContexts = texts.flatMap((t) =>
      t.context && !contextVectors.has(t.context) ? [t.context] : [],
    );
    for (const [text, v] of await embedUnique(newContexts, embedder)) contextVectors.set(text, v);
    const queryVectors = await embedUnique(
      texts.map((t) => t.query),
      embedder,
    );

    db.transaction((tx) => {
      rows.forEach((row, i) => {
        const t = texts[i];
        if (!t) return;
        const context = t.context ? (contextVectors.get(t.context) ?? null) : null;
        const query = queryVectors.get(t.query) as Float32Array;
        const vector = vectorToBlob(combineVectors(context, query));
        const queryVector = vectorToBlob(query);
        tx.insert(embeddings)
          .values({ recordId: row.id, projectId, model: embedder.model, vector, queryVector })
          .onConflictDoUpdate({
            target: embeddings.recordId,
            set: { model: embedder.model, vector, queryVector, x: null, y: null },
          })
          .run();
      });
    });
    done += rows.length;
    report(done, total);
  }
  return done;
}

function outputText(output: IncumbentOutput): string {
  if (output.content) return output.content;
  return output.toolCalls.map((c) => `${c.function.name}(${c.function.arguments})`).join("; ");
}

export function createClusterJob(resolveDeps: () => ClusterDeps): JobHandler {
  return async (job, ctx) => {
    const payload = clusterPayloadSchema.parse(job.payload);
    const { db, log, signal } = ctx;
    const project = db.select().from(projects).where(eq(projects.id, payload.projectId)).get();
    if (!project) throw new Error(`Project ${payload.projectId} not found`);
    const deps = resolveDeps();

    const embedded = await embedMissing(
      db,
      project.id,
      deps,
      (done, total) => ctx.setProgress({ stage: "embedding", done, total }),
      signal,
    );

    ctx.setProgress({ stage: "clustering" });
    const rows = db
      .select({ id: embeddings.recordId, vector: embeddings.vector, taskKind: logRecords.taskKind })
      .from(embeddings)
      .innerJoin(logRecords, eq(logRecords.id, embeddings.recordId))
      .where(eq(embeddings.projectId, project.id))
      .orderBy(asc(embeddings.recordId))
      .all();
    if (rows.length === 0) throw new Error(`Project ${project.id} has no records to cluster`);
    const points = rows.map((r) => blobToVector(r.vector));
    const result = clusterPoints(points, { seed: payload.seed });
    const projection = pca2d(points);
    if (signal.aborted) throw new Error("Cluster job aborted");

    const members = result.clusters.map(() => [] as number[]);
    result.assignments.forEach((c, i) => members[c]?.push(i));
    const saved = result.clusters.map((c) => {
      const idx = members[c.index] ?? [];
      const [x, y] = projectPoint(projection, c.centroid);
      return {
        id: nanoid(10),
        ordinal: c.index + 1,
        size: c.size,
        trafficShare: c.trafficShare,
        centroid: c.centroid,
        taskKind: majorityTaskKind(countTaskKinds(idx.map((i) => rows[i]?.taskKind ?? "other"))),
        x,
        y,
        members: idx,
      };
    });

    // Re-clustering replaces the previous clusters, including manual renames and merges.
    db.transaction((tx) => {
      tx.update(logRecords)
        .set({ clusterId: null })
        .where(eq(logRecords.projectId, project.id))
        .run();
      tx.delete(clusters).where(eq(clusters.projectId, project.id)).run();
      for (const c of saved) {
        tx.insert(clusters)
          .values({
            id: c.id,
            projectId: project.id,
            ordinal: c.ordinal,
            label: `Cluster ${c.ordinal}`,
            description: "Not named yet.",
            labelSource: "fallback",
            taskKind: c.taskKind,
            size: c.size,
            trafficShare: c.trafficShare,
            centroid: vectorToBlob(c.centroid),
            x: c.x,
            y: c.y,
          })
          .run();
        for (const m of c.members) {
          const row = rows[m];
          if (row)
            tx.update(logRecords).set({ clusterId: c.id }).where(eq(logRecords.id, row.id)).run();
        }
      }
      rows.forEach((row, i) => {
        const [x, y] = projection.coords[i] ?? [null, null];
        tx.update(embeddings).set({ x, y }).where(eq(embeddings.recordId, row.id)).run();
      });
    });

    let fallbacks = 0;
    for (const [n, c] of saved.entries()) {
      if (signal.aborted) throw new Error("Cluster job aborted");
      ctx.setProgress({ stage: "labelling", done: n, total: saved.length });
      const nearest = nearestToCentroid(points, c.members, c.centroid, LABEL_EXAMPLES);
      const examples = nearest.flatMap((i) => {
        const id = rows[i]?.id;
        if (id === undefined) return [];
        const r = db
          .select({ request: logRecords.request, output: logRecords.incumbentOutput })
          .from(logRecords)
          .where(eq(logRecords.id, id))
          .get();
        if (!r) return [];
        return [
          {
            system: systemPrompt(r.request.messages),
            user: lastUserMessage(r.request.messages),
            output: outputText(r.output),
          },
        ];
      });
      const label = await labelCluster(c.ordinal - 1, examples, deps.complete);
      if (label.source === "fallback") {
        fallbacks++;
        log.warn("cluster label fallback", {
          clusterId: c.id,
          failure: label.failure,
          errorName: label.errorName,
        });
      }
      db.update(clusters)
        .set({ label: label.label, description: label.description, labelSource: label.source })
        .where(eq(clusters.id, c.id))
        .run();
    }

    const summary = {
      stage: "done",
      records: rows.length,
      embedded,
      chosenK: result.chosenK,
      clusters: saved.length,
      silhouette: result.silhouetteByK[result.chosenK] ?? null,
      labelFallbacks: fallbacks,
    };
    ctx.setProgress(summary);
    log.info("cluster finished", summary);
  };
}
