import { noopJob, type JobHandler } from "./handlers";
import { ingestJob } from "./jobs/ingest";

export const handlers: Record<string, JobHandler> = {
  noop: noopJob,
  ingest: ingestJob,
};
