import { and, count, desc, eq } from "drizzle-orm";
import { blobToVector, vectorToBlob } from "@/core/embed/blob";
import { mergeCentroids, mergePositions } from "@/core/cluster/merge";
import { majorityTaskKind } from "@/core/cluster/select";
import type { Db } from "./client";
import { clusters, evalCases, logRecords } from "./schema";

export type ClusterRow = typeof clusters.$inferSelect;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Clusters without the centroid blob, largest first. Safe to send to the browser. */
export function listClusters(db: Db, projectId: string) {
  return db
    .select({
      id: clusters.id,
      ordinal: clusters.ordinal,
      label: clusters.label,
      description: clusters.description,
      labelSource: clusters.labelSource,
      taskKind: clusters.taskKind,
      size: clusters.size,
      trafficShare: clusters.trafficShare,
      x: clusters.x,
      y: clusters.y,
    })
    .from(clusters)
    .where(eq(clusters.projectId, projectId))
    .orderBy(desc(clusters.size), clusters.ordinal)
    .all();
}

export class ClusterNotFoundError extends Error {
  override readonly name = "ClusterNotFoundError";
  constructor(readonly clusterId: string) {
    super(`Cluster ${clusterId} not found in this project`);
  }
}

function getCluster(db: Db | Tx, projectId: string, clusterId: string): ClusterRow {
  const row = db
    .select()
    .from(clusters)
    .where(and(eq(clusters.projectId, projectId), eq(clusters.id, clusterId)))
    .get();
  if (!row) throw new ClusterNotFoundError(clusterId);
  return row;
}

export function renameCluster(
  db: Db,
  projectId: string,
  clusterId: string,
  patch: { label?: string | undefined; description?: string | undefined },
): void {
  getCluster(db, projectId, clusterId);
  db.update(clusters)
    .set({
      ...(patch.label === undefined ? {} : { label: patch.label }),
      ...(patch.description === undefined ? {} : { description: patch.description }),
      labelSource: "manual",
    })
    .where(eq(clusters.id, clusterId))
    .run();
}

/** Moves every record of `sourceId` into `targetId` and deletes the source cluster. */
export function mergeClusters(db: Db, projectId: string, sourceId: string, targetId: string): void {
  if (sourceId === targetId) throw new Error("Cannot merge a cluster into itself");
  db.transaction((tx) => {
    const source = getCluster(tx, projectId, sourceId);
    const target = getCluster(tx, projectId, targetId);
    tx.update(logRecords)
      .set({ clusterId: targetId })
      .where(and(eq(logRecords.projectId, projectId), eq(logRecords.clusterId, sourceId)))
      .run();
    const kinds = tx
      .select({ kind: logRecords.taskKind, n: count() })
      .from(logRecords)
      .where(and(eq(logRecords.projectId, projectId), eq(logRecords.clusterId, targetId)))
      .groupBy(logRecords.taskKind)
      .all();
    const sides = [
      { ...source, centroid: blobToVector(source.centroid) },
      { ...target, centroid: blobToVector(target.centroid) },
    ] as const;
    tx.update(clusters)
      .set({
        size: source.size + target.size,
        trafficShare: source.trafficShare + target.trafficShare,
        taskKind: majorityTaskKind(new Map(kinds.map((k) => [k.kind, k.n]))),
        centroid: vectorToBlob(mergeCentroids(sides[0], sides[1])),
        ...mergePositions(source, target),
      })
      .where(eq(clusters.id, targetId))
      .run();
    // Keep the source's eval cases; they now belong to the merged cluster.
    tx.update(evalCases)
      .set({ clusterId: targetId })
      .where(eq(evalCases.clusterId, sourceId))
      .run();
    tx.delete(clusters).where(eq(clusters.id, sourceId)).run();
  });
}
