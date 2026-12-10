import { sql } from "drizzle-orm";
import { integer, sqliteTable, text, index, uniqueIndex } from "drizzle-orm/sqlite-core";
import { taskKinds, type IncumbentOutput, type ReplayableRequest } from "@/core/ingest/types";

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
