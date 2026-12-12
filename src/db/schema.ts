import { sql } from "drizzle-orm";
import {
  blob,
  integer,
  real,
  sqliteTable,
  text,
  index,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { taskKinds, type IncumbentOutput, type ReplayableRequest } from "@/core/ingest/types";
import { STRATA } from "@/core/sample/types";
import type { Vote } from "@/core/score/judge";
import { SCORE_METHODS, VERDICTS, type CheckResult } from "@/core/score/types";

export const jobStatus = ["queued", "running", "done", "failed"] as const;
export type JobStatus = (typeof jobStatus)[number];

export const jobs = sqliteTable(
  "jobs",
  {
    id: text("id").primaryKey(),
    type: text("type").notNull(),
    payload: text("payload", { mode: "json" })
      .$type<unknown>()
      .notNull()
      .default(sql`'{}'`),
    status: text("status", { enum: jobStatus }).notNull().default("queued"),
    progress: text("progress", { mode: "json" }).$type<unknown>(),
    error: text("error"),
    lockedAt: integer("locked_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch('subsec') * 1000)`),
    finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
  },
  (t) => [index("jobs_status_created_idx").on(t.status, t.createdAt)],
);

const now = sql`(unixepoch('subsec') * 1000)`;

export const projects = sqliteTable("projects", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  /** Mask emails, phone numbers and long digit runs on ingest. */
  redact: integer("redact", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(now),
});

export const logRecords = sqliteTable(
  "log_records",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    externalId: text("external_id"),
    hash: text("hash").notNull(),
    ts: integer("ts", { mode: "timestamp_ms" }),
    incumbentModel: text("incumbent_model").notNull(),
    request: text("request", { mode: "json" }).$type<ReplayableRequest>().notNull(),
    incumbentOutput: text("incumbent_output", { mode: "json" }).$type<IncumbentOutput>().notNull(),
    promptTokens: integer("prompt_tokens").notNull(),
    completionTokens: integer("completion_tokens").notNull(),
    tokensEstimated: integer("tokens_estimated", { mode: "boolean" }).notNull(),
    latencyMs: integer("latency_ms"),
    taskKind: text("task_kind", { enum: taskKinds }).notNull(),
    clusterId: text("cluster_id"),
  },
  (t) => [
    uniqueIndex("log_records_project_hash_uq").on(t.projectId, t.hash),
    index("log_records_project_cluster_idx").on(t.projectId, t.clusterId),
  ],
);

/** One combined vector per log record (Float32 BLOB) plus its 2D position for the scatter plot. */
export const embeddings = sqliteTable(
  "embeddings",
  {
    recordId: integer("record_id")
      .primaryKey()
      .references(() => logRecords.id, { onDelete: "cascade" }),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    model: text("model").notNull(),
    /** Clustering vector: system prompt and tools combined with the last user message. */
    vector: blob("vector", { mode: "buffer" }).notNull(),
    /** Last user message alone. Used to tell near-duplicate requests apart within a cluster. */
    queryVector: blob("query_vector", { mode: "buffer" }),
    x: real("x"),
    y: real("y"),
  },
  (t) => [index("embeddings_project_idx").on(t.projectId)],
);

export const labelSources = ["model", "fallback", "manual"] as const;
export type LabelSource = (typeof labelSources)[number];

export const clusters = sqliteTable(
  "clusters",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    /** 1-based position by size at clustering time; "Cluster N" uses it. */
    ordinal: integer("ordinal").notNull(),
    label: text("label").notNull(),
    description: text("description").notNull().default(""),
    labelSource: text("label_source", { enum: labelSources }).notNull(),
    taskKind: text("task_kind", { enum: taskKinds }).notNull(),
    size: integer("size").notNull(),
    trafficShare: real("traffic_share").notNull(),
    centroid: blob("centroid", { mode: "buffer" }).notNull(),
    x: real("x"),
    y: real("y"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(now),
  },
  (t) => [index("clusters_project_idx").on(t.projectId)],
);

/**
 * The eval set: records sampled from each cluster. Re-sampling keeps pinned and
 * excluded cases (exclusions stop a record from being picked again).
 */
export const evalCases = sqliteTable(
  "eval_cases",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    clusterId: text("cluster_id")
      .notNull()
      .references(() => clusters.id, { onDelete: "cascade" }),
    recordId: integer("record_id")
      .notNull()
      .references(() => logRecords.id, { onDelete: "cascade" }),
    stratum: text("stratum", { enum: STRATA }).notNull(),
    /** Pick order within the cluster, 0-based. */
    rank: integer("rank").notNull(),
    pinned: integer("pinned", { mode: "boolean" }).notNull().default(false),
    excluded: integer("excluded", { mode: "boolean" }).notNull().default(false),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(now),
  },
  (t) => [
    uniqueIndex("eval_cases_project_record_uq").on(t.projectId, t.recordId),
    index("eval_cases_cluster_idx").on(t.clusterId),
  ],
);

export const runStatus = ["queued", "running", "done", "failed", "cancelled"] as const;
export type RunStatus = (typeof runStatus)[number];

/** One head-to-head of candidate models on a project's eval set. */
export const runs = sqliteTable(
  "runs",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    status: text("status", { enum: runStatus }).notNull().default("queued"),
    /**
     * `mock` runs used synthetic models and prices; reports must say so. `direct`
     * runs called the Claude API with cost from list prices, not a gateway.
     */
    profile: text("profile", { enum: ["real", "mock", "direct"] }).notNull(),
    qualityBar: real("quality_bar").notNull(),
    rerunIncumbent: integer("rerun_incumbent", { mode: "boolean" }).notNull(),
    estimateUsd: real("estimate_usd"),
    /** Catalog sync time of the prices used for the estimate and catalog costs. */
    pricesAsOf: text("prices_as_of").notNull(),
    jobId: text("job_id"),
    error: text("error"),
    /** Token of the read-only share link `/r/:token`; null until one is made. */
    shareToken: text("share_token"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(now),
    startedAt: integer("started_at", { mode: "timestamp_ms" }),
    finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
  },
  (t) => [
    index("runs_project_idx").on(t.projectId),
    uniqueIndex("runs_share_token_uq").on(t.shareToken),
  ],
);

/** Models in a run, with the prices and capabilities they had when the run was created. */
export const runCandidates = sqliteTable(
  "run_candidates",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    runId: text("run_id")
      .notNull()
      .references(() => runs.id, { onDelete: "cascade" }),
    modelId: text("model_id").notNull(),
    label: text("label").notNull(),
    role: text("role", { enum: ["incumbent", "candidate"] }).notNull(),
    supportsTools: integer("supports_tools", { mode: "boolean" }).notNull(),
    supportsJsonMode: integer("supports_json_mode", { mode: "boolean" }).notNull(),
    inputPricePerMTok: real("input_price_per_mtok"),
    outputPricePerMTok: real("output_price_per_mtok"),
  },
  (t) => [uniqueIndex("run_candidates_run_model_uq").on(t.runId, t.modelId)],
);

export const replayStatus = ["ok", "error", "skipped"] as const;
export type ReplayStatus = (typeof replayStatus)[number];

/** One eval case replayed on one model. A run never repeats an `ok` or `skipped` replay. */
export const replays = sqliteTable(
  "replays",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    runId: text("run_id")
      .notNull()
      .references(() => runs.id, { onDelete: "cascade" }),
    evalCaseId: text("eval_case_id")
      .notNull()
      .references(() => evalCases.id, { onDelete: "cascade" }),
    modelId: text("model_id").notNull(),
    status: text("status", { enum: replayStatus }).notNull(),
    output: text("output", { mode: "json" }).$type<IncumbentOutput>(),
    finishReason: text("finish_reason"),
    ttftMs: real("ttft_ms"),
    totalMs: real("total_ms"),
    promptTokens: integer("prompt_tokens"),
    completionTokens: integer("completion_tokens"),
    /** `usage.cost` from the gateway: the real cost. */
    costUsd: real("cost_usd"),
    catalogCostUsd: real("catalog_cost_usd"),
    costMismatch: integer("cost_mismatch", { mode: "boolean" }).notNull().default(false),
    attempts: integer("attempts"),
    retries: integer("retries").notNull().default(0),
    /** Non-empty means the gateway changed the request: not comparable. */
    droppedParams: text("dropped_params", { mode: "json" })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
    errorKind: text("error_kind"),
    errorMessage: text("error_message"),
    skipReason: text("skip_reason"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(now),
  },
  (t) => [
    uniqueIndex("replays_run_case_model_uq").on(t.runId, t.evalCaseId, t.modelId),
    index("replays_run_model_idx").on(t.runId, t.modelId),
  ],
);

/**
 * One candidate replay scored against the incumbent's logged answer. `verdict` is
 * null while the judge has not decided (or failed); the score job retries those.
 * A reviewer's override is kept beside the original verdict and wins in the stats.
 */
export const scores = sqliteTable(
  "scores",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    runId: text("run_id")
      .notNull()
      .references(() => runs.id, { onDelete: "cascade" }),
    replayId: integer("replay_id")
      .notNull()
      .references(() => replays.id, { onDelete: "cascade" }),
    hardChecks: text("hard_checks", { mode: "json" }).$type<CheckResult[]>().notNull(),
    hardChecksPassed: integer("hard_checks_passed", { mode: "boolean" }).notNull(),
    verdict: text("verdict", { enum: VERDICTS }),
    method: text("method", { enum: SCORE_METHODS }),
    reasoning: text("reasoning"),
    judgeModel: text("judge_model"),
    judgeVotes: text("judge_votes", { mode: "json" }).$type<Vote[]>(),
    judgeCalls: integer("judge_calls").notNull().default(0),
    /** `usage.cost` of the judge calls: tracked apart from replay cost. */
    judgeCostUsd: real("judge_cost_usd"),
    judgeCatalogCostUsd: real("judge_catalog_cost_usd"),
    judgeError: text("judge_error"),
    overrideVerdict: text("override_verdict", { enum: VERDICTS }),
    overrideNote: text("override_note"),
    overriddenAt: integer("overridden_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(now),
  },
  (t) => [uniqueIndex("scores_replay_uq").on(t.replayId), index("scores_run_idx").on(t.runId)],
);
