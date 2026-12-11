import { eq } from "drizzle-orm";
import type { ReplayErrorKind } from "@/core/replay/types";
import type { Db } from "@/db/client";
import { runs } from "@/db/schema";
import type { LogFields, Logger } from "@/lib/logger";

/** Errors that will hit every remaining call too: stop the run instead of burning through it. */
export const FATAL: ReadonlySet<ReplayErrorKind> = new Set(["insufficient_quota", "auth"]);

export class RunStoppedError extends Error {
  override readonly name = "RunStoppedError";
}

export type StopReason = "shutdown" | "cancelled" | ReplayErrorKind;

export function setRun(db: Db, runId: string, patch: Partial<typeof runs.$inferInsert>) {
  db.update(runs).set(patch).where(eq(runs.id, runId)).run();
}

/**
 * One abort signal for all of a run's in-flight calls. It fires on worker shutdown,
 * when the run is cancelled (polled), or when `halt` is called after a fatal error.
 */
export function watchRun(db: Db, runId: string, shutdown: AbortSignal, pollMs: number) {
  const stop = new AbortController();
  let reason: StopReason | null = null;
  const halt = (why: StopReason) => {
    if (reason) return;
    reason = why;
    stop.abort();
  };
  const onShutdown = () => halt("shutdown");
  shutdown.addEventListener("abort", onShutdown);
  if (shutdown.aborted) halt("shutdown");
  const timer = setInterval(() => {
    const status = db.select({ s: runs.status }).from(runs).where(eq(runs.id, runId)).get()?.s;
    if (status === "cancelled") halt("cancelled");
  }, pollMs);
  return {
    signal: stop.signal,
    halt,
    reason: () => reason,
    dispose: () => {
      clearInterval(timer);
      shutdown.removeEventListener("abort", onShutdown);
    },
  };
}

/**
 * Settles a run that stopped early. Shutdown throws `RunStoppedError` so the job is
 * requeued; cancel keeps the status; fatal errors fail the run with a readable reason.
 * Returns false if the run did not stop early.
 */
export function settleStoppedRun(
  db: Db,
  log: Logger,
  args: {
    runId: string;
    reason: StopReason | null;
    source: "gateway" | "judge";
    summary: LogFields;
  },
): boolean {
  const { runId, reason, source, summary } = args;
  if (reason === null) return false;
  if (reason === "shutdown")
    throw new RunStoppedError("Worker stopped; the run resumes on restart");
  if (reason === "cancelled") {
    setRun(db, runId, { finishedAt: new Date() });
    log.info("run cancelled", summary);
    return true;
  }
  const who = source === "judge" ? "the judge's gateway" : "the gateway";
  const error =
    reason === "insufficient_quota"
      ? `Stopped: ${who} reports no credit or quota left (HTTP 429 insufficient_quota).`
      : `Stopped: ${who} rejected the API key.`;
  setRun(db, runId, { status: "failed", error, finishedAt: new Date() });
  log.warn("run stopped", { ...summary, reason, source });
  return true;
}
