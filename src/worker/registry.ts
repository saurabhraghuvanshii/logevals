import { noopJob, type JobHandler } from "./handlers";
import { clusterDeps, replayDeps } from "./deps";
import { createClusterJob } from "./jobs/cluster";
import { ingestJob } from "./jobs/ingest";
import { createReplayJob } from "./jobs/replay";
import { sampleJob } from "./jobs/sample";

export const handlers: Record<string, JobHandler> = {
  noop: noopJob,
  ingest: ingestJob,
  cluster: createClusterJob(clusterDeps),
  sample: sampleJob,
  replay: createReplayJob(replayDeps),
};
