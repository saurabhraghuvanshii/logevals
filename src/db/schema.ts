import { sql } from "drizzle-orm";
import { integer, sqliteTable, text, index } from "drizzle-orm/sqlite-core";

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
