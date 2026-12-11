import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, sqlitePathFromUrl, type Db } from "@/db/client";
import { jobs } from "@/db/schema";
import { createLogger } from "@/lib/logger";
import type { JobHandler } from "./handlers";
import { handlers as defaultHandlers } from "./registry";
import { claimNextJob, enqueueJob, requeueInterruptedJobs } from "./queue";
import { runOnce } from "./runner";

const silent = createLogger({}, () => undefined);
let db: Db;
let close: () => void;

beforeEach(() => {
  const opened = openDb(":memory:");
  migrate(opened.db, { migrationsFolder: "./src/db/migrations" });
  db = opened.db;
  close = () => opened.sqlite.close();
});
afterEach(() => close());

const getJob = (id: string) => db.select().from(jobs).where(eq(jobs.id, id)).get();

describe("worker", () => {
  it("runs a noop job to done", async () => {
    const id = enqueueJob(db, "noop");
    expect(await runOnce(db, defaultHandlers, silent, new AbortController().signal)).toBe(true);
    const job = getJob(id);
    expect(job?.status).toBe("done");
    expect(job?.progress).toEqual({ done: 1, total: 1 });
    expect(job?.finishedAt).toBeInstanceOf(Date);
  });

  it("returns false on an empty queue", async () => {
    expect(await runOnce(db, defaultHandlers, silent, new AbortController().signal)).toBe(false);
  });

  it("marks a throwing job failed with the error", async () => {
    const boom: JobHandler = async () => {
      throw new RangeError("bad input");
    };
    const id = enqueueJob(db, "boom");
    await runOnce(db, { boom }, silent, new AbortController().signal);
    expect(getJob(id)).toMatchObject({ status: "failed", error: "RangeError: bad input" });
  });

  it("fails jobs with no handler", async () => {
    const id = enqueueJob(db, "mystery");
    await runOnce(db, defaultHandlers, silent, new AbortController().signal);
    expect(getJob(id)?.error).toMatch(/UnknownJobTypeError/);
  });

  it("claims jobs oldest first and never twice", () => {
    const first = enqueueJob(db, "noop");
    const second = enqueueJob(db, "noop");
    db.update(jobs)
      .set({ createdAt: new Date(1000) })
      .where(eq(jobs.id, first))
      .run();
    db.update(jobs)
      .set({ createdAt: new Date(2000) })
      .where(eq(jobs.id, second))
      .run();
    expect(claimNextJob(db)?.id).toBe(first);
    expect(claimNextJob(db)?.id).toBe(second);
    expect(claimNextJob(db)).toBeNull();
  });

  it("requeues a job interrupted by worker shutdown instead of failing it", async () => {
    const id = enqueueJob(db, "stoppable");
    const shutdown = new AbortController();
    const stoppable: JobHandler = async (_job, ctx) => {
      shutdown.abort();
      if (ctx.signal.aborted) throw new Error("stopped mid-job");
    };
    await runOnce(db, { stoppable }, silent, shutdown.signal);
    expect(getJob(id)).toMatchObject({ status: "queued", error: null, lockedAt: null });
  });

  it("requeues jobs left running by a crashed worker", () => {
    const id = enqueueJob(db, "noop");
    claimNextJob(db);
    expect(requeueInterruptedJobs(db)).toBe(1);
    expect(getJob(id)).toMatchObject({ status: "queued", lockedAt: null });
  });
});

describe("sqlitePathFromUrl", () => {
  it("strips the file: prefix", () => {
    expect(sqlitePathFromUrl("file:./data/app.db")).toBe("./data/app.db");
    expect(sqlitePathFromUrl(":memory:")).toBe(":memory:");
  });
});
