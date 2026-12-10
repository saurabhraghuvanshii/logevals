import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { count, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { jobs, logRecords, projects } from "@/db/schema";
import { testContext, testDb } from "@/test/db";
import { ingestJob } from "./ingest";

let db: Db;
let close: () => void;
beforeEach(() => ({ db, close } = testDb()));
afterEach(() => close());

function fakeJob(payload: unknown) {
  return {
    id: "j",
    type: "ingest",
    payload,
    status: "running" as const,
    progress: null,
    error: null,
    lockedAt: null,
    createdAt: new Date(),
    finishedAt: null,
  };
}

async function ingest(file: string, projectId = "p1") {
  const progress: unknown[] = [];
  const filePath = file.includes("/") ? file : `fixtures/logs/${file}`;
  await ingestJob(fakeJob({ projectId, filePath }), testContext(db, progress));
  return progress.at(-1) as {
    linesRead: number;
    accepted: number;
    duplicates: number;
    rejected: Record<string, number>;
  };
}

describe("ingest job", () => {
  beforeEach(() => {
    db.insert(projects).values({ id: "p1", name: "test" }).run();
  });

  it("ingests small-valid with every task kind, and is idempotent", async () => {
    const first = await ingest("small-valid.jsonl");
    expect(first.linesRead).toBe(49);
    expect(first.rejected).toEqual({});
    expect(first.accepted + first.duplicates).toBe(49);
    const kinds = db
      .select({ k: logRecords.taskKind, n: count() })
      .from(logRecords)
      .groupBy(logRecords.taskKind)
      .all();
    expect(new Set(kinds.map((r) => r.k))).toEqual(
      new Set(["chat", "extraction", "classification", "tool_call", "other"]),
    );
    // Task kinds follow the synthetic task of each line: 12 of each, minus exact duplicates.
    expect(kinds.find((r) => r.k === "other")?.n).toBe(1);

    const second = await ingest("small-valid.jsonl");
    expect(second.accepted).toBe(0);
    expect(db.select({ n: count() }).from(logRecords).get()?.n).toBe(first.accepted);
  });

  it("reports rejection reasons for mixed-bad", async () => {
    const stats = await ingest("mixed-bad.jsonl");
    expect(stats.rejected).toEqual({
      invalid_json: 1,
      unknown_shape: 1,
      missing_model: 1,
      no_messages: 1,
      streaming_fragment: 1,
      empty_output: 1,
      too_many_tokens: 1,
    });
    expect(stats.accepted).toBe(10);
    expect(stats.duplicates).toBe(1);
  });

  it("redacts when the project asks for it", async () => {
    db.update(projects).set({ redact: true }).where(eq(projects.id, "p1")).run();
    const dir = mkdtempSync(join(tmpdir(), "redact-"));
    const file = join(dir, "pii.jsonl");
    const line = {
      model: "m",
      messages: [{ role: "user", content: "I am me@example.com" }],
      output: "Mail sent to me@example.com",
    };
    writeFileSync(file, JSON.stringify(line) + "\n");
    await ingest(file);
    const row = db.select().from(logRecords).get();
    expect(JSON.stringify(row?.request)).toContain("[EMAIL]");
    expect(row?.incumbentOutput.content).toBe("Mail sent to [EMAIL]");
  });

  it("fails loudly for a missing project", async () => {
    await expect(ingest("small-valid.jsonl", "nope")).rejects.toThrow(/not found/);
    expect(db.select().from(jobs).all()).toHaveLength(0);
  });
});
