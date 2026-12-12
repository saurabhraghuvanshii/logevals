import { and, count, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import type { Db } from "./client";
import { clusters, evalCases, jobs, logRecords, projects, runs } from "./schema";

export const PROJECT_JOB_TYPES = ["ingest", "cluster", "sample"] as const;
export type ProjectJobType = (typeof PROJECT_JOB_TYPES)[number];

export type StepState = "todo" | "running" | "done" | "failed";

export type ProjectJob = {
  id: string;
  status: (typeof jobs.$inferSelect)["status"];
  progress: unknown;
  error: string | null;
  createdAt: Date;
};

/** Latest job of each project-level type (ingest, cluster, sample). */
function latestProjectJobs(db: Db, projectId: string) {
  const rows = db
    .select({
      id: jobs.id,
      type: jobs.type,
      status: jobs.status,
      progress: jobs.progress,
      error: jobs.error,
      createdAt: jobs.createdAt,
    })
    .from(jobs)
    .where(
      and(
        inArray(jobs.type, [...PROJECT_JOB_TYPES]),
        eq(sql`json_extract(${jobs.payload}, '$.projectId')`, projectId),
      ),
    )
    .orderBy(desc(jobs.createdAt))
    .all();
  const latest: Partial<Record<ProjectJobType, ProjectJob>> = {};
  for (const { type, ...job } of rows) {
    const t = type as ProjectJobType;
    latest[t] ??= job;
  }
  return latest;
}

function stepState(job: ProjectJob | undefined, hasData: boolean): StepState {
  if (job && (job.status === "queued" || job.status === "running")) return "running";
  if (job?.status === "failed") return "failed";
  return hasData ? "done" : "todo";
}

/** Everything the sidebar and step pages need: counts, step states and live jobs. No log content. */
export function getProjectOverview(db: Db, projectId: string) {
  const project = db.select().from(projects).where(eq(projects.id, projectId)).get();
  if (!project) return null;
  const n = (q: { n: number } | undefined) => q?.n ?? 0;
  const records = n(
    db.select({ n: count() }).from(logRecords).where(eq(logRecords.projectId, projectId)).get(),
  );
  const clusterCount = n(
    db.select({ n: count() }).from(clusters).where(eq(clusters.projectId, projectId)).get(),
  );
  const caseCount = n(
    db
      .select({ n: count() })
      .from(evalCases)
      .where(and(eq(evalCases.projectId, projectId), eq(evalCases.excluded, false)))
      .get(),
  );
  const runRows = db
    .select({
      id: runs.id,
      status: runs.status,
      profile: runs.profile,
      createdAt: runs.createdAt,
      finishedAt: runs.finishedAt,
    })
    .from(runs)
    .where(eq(runs.projectId, projectId))
    .orderBy(desc(runs.createdAt))
    .all();
  const latestRun = runRows[0] ?? null;
  const latestDoneRun = runRows.find((r) => r.status === "done") ?? null;
  const jobsByType = latestProjectJobs(db, projectId);
  const runState: StepState = !latestRun
    ? "todo"
    : latestRun.status === "queued" || latestRun.status === "running"
      ? "running"
      : latestRun.status === "failed"
        ? "failed"
        : latestRun.status === "cancelled"
          ? "todo"
          : "done";
  return {
    project,
    counts: { records, clusters: clusterCount, cases: caseCount, runs: runRows.length },
    jobs: jobsByType,
    runs: runRows,
    latestRun,
    latestDoneRun,
    steps: {
      upload: stepState(jobsByType.ingest, records > 0),
      clusters: stepState(jobsByType.cluster, clusterCount > 0),
      evalSet: stepState(jobsByType.sample, caseCount > 0),
      run: runState,
      report: latestDoneRun ? ("done" as const) : ("todo" as const),
    },
  };
}

export type ProjectOverview = NonNullable<ReturnType<typeof getProjectOverview>>;

/** Projects, newest first, with their record and run counts. */
export function listProjectSummaries(db: Db) {
  const rows = db.select().from(projects).orderBy(desc(projects.createdAt)).all();
  const recordCounts = new Map(
    db
      .select({ id: logRecords.projectId, n: count() })
      .from(logRecords)
      .groupBy(logRecords.projectId)
      .all()
      .map((r) => [r.id, r.n]),
  );
  const runCounts = new Map(
    db
      .select({ id: runs.projectId, n: count() })
      .from(runs)
      .groupBy(runs.projectId)
      .all()
      .map((r) => [r.id, r.n]),
  );
  return rows.map((p) => ({
    ...p,
    records: recordCounts.get(p.id) ?? 0,
    runs: runCounts.get(p.id) ?? 0,
  }));
}

/**
 * Puts a cancelled or failed run back in the queue. Its replay job skips calls that
 * already succeeded and queues scoring when the replays are done.
 * Returns false if the run is missing or not stopped.
 */
export function reopenStoppedRun(db: Db, runId: string): boolean {
  return (
    db
      .update(runs)
      .set({ status: "queued", error: null, finishedAt: null })
      .where(and(eq(runs.id, runId), inArray(runs.status, ["cancelled", "failed"])))
      .run().changes > 0
  );
}

/** The run's share token, made on first use. Null if the run is missing. */
export function ensureShareToken(db: Db, runId: string): string | null {
  const run = db.select({ token: runs.shareToken }).from(runs).where(eq(runs.id, runId)).get();
  if (!run) return null;
  if (run.token) return run.token;
  const token = nanoid(24);
  db.update(runs).set({ shareToken: token }).where(eq(runs.id, runId)).run();
  return token;
}

export function revokeShareToken(db: Db, runId: string): boolean {
  return (
    db
      .update(runs)
      .set({ shareToken: null })
      .where(and(eq(runs.id, runId), isNotNull(runs.shareToken)))
      .run().changes > 0
  );
}

export function runIdForShareToken(db: Db, token: string): string | null {
  return db.select({ id: runs.id }).from(runs).where(eq(runs.shareToken, token)).get()?.id ?? null;
}
