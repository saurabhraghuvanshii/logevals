import { and, asc, desc, eq } from "drizzle-orm";
import { toEvalSetLine, type EvalSetLine } from "@/core/export/evalSet";
import { SAMPLE_DEFAULTS, STRATA, type Stratum } from "@/core/sample/types";
import type { Db } from "./client";
import { clusters, evalCases, logRecords } from "./schema";

/** Eval cases (IDs and flags only, no log content) and a summary per cluster. */
export function getEvalSet(db: Db, projectId: string) {
  const cases = db
    .select({
      id: evalCases.id,
      clusterId: evalCases.clusterId,
      recordId: evalCases.recordId,
      stratum: evalCases.stratum,
      rank: evalCases.rank,
      pinned: evalCases.pinned,
      excluded: evalCases.excluded,
    })
    .from(evalCases)
    .where(eq(evalCases.projectId, projectId))
    .orderBy(asc(evalCases.clusterId), asc(evalCases.rank))
    .all();
  const clusterRows = db
    .select({
      id: clusters.id,
      label: clusters.label,
      taskKind: clusters.taskKind,
      size: clusters.size,
    })
    .from(clusters)
    .where(eq(clusters.projectId, projectId))
    .orderBy(desc(clusters.size), asc(clusters.ordinal))
    .all();
  const summary = clusterRows.map((c) => {
    const active = cases.filter((e) => e.clusterId === c.id && !e.excluded);
    const byStratum = Object.fromEntries(
      STRATA.map((s) => [s, active.filter((e) => e.stratum === s).length]),
    ) as Record<Stratum, number>;
    return {
      clusterId: c.id,
      label: c.label,
      taskKind: c.taskKind,
      size: c.size,
      cases: active.length,
      byStratum,
      tooSmall: active.length < SAMPLE_DEFAULTS.minCases,
    };
  });
  return { clusters: summary, cases };
}

export class EvalCaseNotFoundError extends Error {
  override readonly name = "EvalCaseNotFoundError";
  constructor(readonly caseId: string) {
    super(`Eval case ${caseId} not found in this project`);
  }
}

/** Pin or exclude a case. Pinning clears `excluded` and excluding clears `pinned`. */
export function setCaseFlags(
  db: Db,
  projectId: string,
  caseId: string,
  flags: { pinned?: boolean | undefined; excluded?: boolean | undefined },
): void {
  const set = {
    ...(flags.pinned === undefined ? {} : { pinned: flags.pinned }),
    ...(flags.excluded === undefined ? {} : { excluded: flags.excluded }),
    ...(flags.pinned ? { excluded: false } : {}),
    ...(flags.excluded ? { pinned: false } : {}),
  };
  const changed = db
    .update(evalCases)
    .set(set)
    .where(and(eq(evalCases.projectId, projectId), eq(evalCases.id, caseId)))
    .run().changes;
  if (changed === 0) throw new EvalCaseNotFoundError(caseId);
}

/** Export lines for every non-excluded case, largest cluster first, in pick order. */
export function exportEvalSet(db: Db, projectId: string): EvalSetLine[] {
  return db
    .select({
      caseId: evalCases.id,
      recordId: evalCases.recordId,
      stratum: evalCases.stratum,
      pinned: evalCases.pinned,
      clusterId: clusters.id,
      clusterLabel: clusters.label,
      taskKind: clusters.taskKind,
      externalId: logRecords.externalId,
      incumbentModel: logRecords.incumbentModel,
      request: logRecords.request,
      output: logRecords.incumbentOutput,
    })
    .from(evalCases)
    .innerJoin(clusters, eq(clusters.id, evalCases.clusterId))
    .innerJoin(logRecords, eq(logRecords.id, evalCases.recordId))
    .where(and(eq(evalCases.projectId, projectId), eq(evalCases.excluded, false)))
    .orderBy(desc(clusters.size), asc(clusters.ordinal), asc(evalCases.rank))
    .all()
    .map(toEvalSetLine);
}
