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
