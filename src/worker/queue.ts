import { and, asc, eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import type { Db } from "@/db/client";
import { jobs } from "@/db/schema";

export type Job = typeof jobs.$inferSelect;

export function enqueueJob(db: Db, type: string, payload: unknown = {}): string {
  const id = nanoid();
  db.insert(jobs).values({ id, type, payload }).run();
  return id;
}

/** Atomically takes the oldest queued job and marks it running. */
export function claimNextJob(db: Db, now: Date = new Date()): Job | null {
  return db.transaction((tx) => {
    const next = tx
      .select({ id: jobs.id })
      .from(jobs)
      .where(eq(jobs.status, "queued"))
      .orderBy(asc(jobs.createdAt), asc(jobs.id))
      .limit(1)
      .get();
    if (!next) return null;
    const claimed = tx
      .update(jobs)
      .set({ status: "running", lockedAt: now })
      .where(and(eq(jobs.id, next.id), eq(jobs.status, "queued")))
      .returning()
      .get();
    return claimed ?? null;
  });
}

export function setJobProgress(db: Db, id: string, progress: unknown): void {
  db.update(jobs).set({ progress }).where(eq(jobs.id, id)).run();
}

export function completeJob(db: Db, id: string, now: Date = new Date()): void {
  db.update(jobs)
    .set({ status: "done", finishedAt: now, lockedAt: null })
    .where(eq(jobs.id, id))
    .run();
}

export function failJob(db: Db, id: string, error: string, now: Date = new Date()): void {
  db.update(jobs)
    .set({ status: "failed", error, finishedAt: now, lockedAt: null })
    .where(eq(jobs.id, id))
    .run();
}

/** Puts a job back in the queue, e.g. when the worker stops in the middle of it. */
export function requeueJob(db: Db, id: string): void {
  db.update(jobs).set({ status: "queued", lockedAt: null }).where(eq(jobs.id, id)).run();
}

/**
 * There is one worker process, so any job still "running" at startup was
 * interrupted. Put it back in the queue; handlers must be resumable.
 */
export function requeueInterruptedJobs(db: Db): number {
  return db
    .update(jobs)
    .set({ status: "queued", lockedAt: null })
    .where(eq(jobs.status, "running"))
    .run().changes;
}
