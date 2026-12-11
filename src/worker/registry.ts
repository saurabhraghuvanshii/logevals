import { noopJob, type JobHandler } from "./handlers";
import { clusterDeps } from "./deps";
import { createClusterJob } from "./jobs/cluster";
import { ingestJob } from "./jobs/ingest";
import { sampleJob } from "./jobs/sample";

export const handlers: Record<string, JobHandler> = {
  noop: noopJob,
  ingest: ingestJob,
  cluster: createClusterJob(clusterDeps),
  sample: sampleJob,
};
