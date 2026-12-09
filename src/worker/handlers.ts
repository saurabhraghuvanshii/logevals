import type { Db } from "@/db/client";
import type { Logger } from "@/lib/logger";
import type { Job } from "./queue";

export type JobContext = {
  db: Db;
  log: Logger;
  setProgress: (progress: unknown) => void;
  signal: AbortSignal;
};

export type JobHandler = (job: Job, ctx: JobContext) => Promise<void>;

export class UnknownJobTypeError extends Error {
  override readonly name = "UnknownJobTypeError";
  constructor(readonly jobType: string) {
    super(`No handler for job type "${jobType}"`);
  }
}

export const handlers: Record<string, JobHandler> = {
  noop: async (_job, ctx) => {
    ctx.setProgress({ done: 1, total: 1 });
  },
};
