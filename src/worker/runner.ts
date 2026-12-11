import type { Db } from "@/db/client";
import type { Logger } from "@/lib/logger";
import { UnknownJobTypeError, type JobHandler } from "./handlers";
import { claimNextJob, completeJob, failJob, requeueJob, setJobProgress } from "./queue";

/** Runs at most one job. Returns false when the queue was empty. */
export async function runOnce(
  db: Db,
  handlers: Record<string, JobHandler>,
  log: Logger,
  signal: AbortSignal,
): Promise<boolean> {
  const job = claimNextJob(db);
  if (!job) return false;
  const jobLog = log.child({ jobId: job.id, jobType: job.type });
  const started = Date.now();
  jobLog.info("job started");
  try {
    const handler = handlers[job.type];
    if (!handler) throw new UnknownJobTypeError(job.type);
    await handler(job, {
      db,
      log: jobLog,
      setProgress: (progress) => setJobProgress(db, job.id, progress),
      signal,
    });
    completeJob(db, job.id);
    jobLog.info("job done", { durationMs: Date.now() - started });
  } catch (err) {
    if (signal.aborted) {
      // The worker is shutting down; handlers are resumable, so run it again next start.
      requeueJob(db, job.id);
      jobLog.warn("job interrupted, requeued", { durationMs: Date.now() - started });
      return true;
    }
    const error = err instanceof Error ? err : new Error(String(err));
    // Stored message is the error's own; handlers must not put log content in errors.
    failJob(db, job.id, `${error.name}: ${error.message}`);
    jobLog.error("job failed", { error, durationMs: Date.now() - started });
  }
  return true;
}
