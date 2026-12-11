import { and, asc, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseEvalSetJsonl, toJsonl } from "@/core/export/evalSet";
import type { Db } from "@/db/client";
import { mergeClusters } from "@/db/clusters";
import { exportEvalSet, getEvalSet, setCaseFlags } from "@/db/evalSet";
import { evalCases, projects } from "@/db/schema";
import { fakeEmbedder } from "@/test/fakeEmbedder";
import { testContext, testDb } from "@/test/db";
import { createClusterJob } from "./cluster";
import { ingestJob } from "./ingest";
import { sampleJob } from "./sample";

let db: Db;
let close: () => void;
beforeEach(() => ({ db, close } = testDb()));
afterEach(() => close());

function fakeJob(type: string, payload: unknown) {
  return {
    id: "j",
    type,
    payload,
    status: "running" as const,
    progress: null,
    error: null,
    lockedAt: null,
    createdAt: new Date(),
    finishedAt: null,
  };
}

async function sample(payload: Record<string, unknown> = {}) {
  const progress: unknown[] = [];
  await sampleJob(fakeJob("sample", { projectId: "p1", ...payload }), testContext(db, progress));
  return progress.at(-1) as { cases: number; tooSmall: number; byStratum: Record<string, number> };
}

const caseKeys = () =>
  db
    .select({ r: evalCases.recordId, s: evalCases.stratum, k: evalCases.rank })
    .from(evalCases)
    .orderBy(asc(evalCases.recordId))
    .all();

describe("sample job", () => {
  beforeEach(async () => {
    db.insert(projects).values({ id: "p1", name: "test" }).run();
    await ingestJob(
      fakeJob("ingest", { projectId: "p1", filePath: "fixtures/logs/four-groups.jsonl" }),
      testContext(db),
    );
  });

  it("refuses to run before clustering", async () => {
    await expect(sample()).rejects.toThrow("run clustering first");
  });

  describe("after clustering", () => {
    beforeEach(async () => {
      const embedder = fakeEmbedder();
      await createClusterJob(() => ({
        embeddingModel: embedder.model,
        loadEmbedder: async () => embedder,
        complete: async () => '{"label": "Task", "description": "A task."}',
      }))(fakeJob("cluster", { projectId: "p1" }), testContext(db));
    });

    it("gives each cluster with enough data 20 to 60 cases in all three strata", async () => {
      const done = await sample({ maxCases: 30 });
      const { clusters } = getEvalSet(db, "p1");
      expect(clusters).toHaveLength(4);
      for (const c of clusters) {
        if (c.tooSmall) continue;
        expect(c.cases).toBeGreaterThanOrEqual(20);
        expect(c.cases).toBeLessThanOrEqual(30);
        expect(c.byStratum.typical).toBeGreaterThan(0);
        expect(c.byStratum.diverse).toBeGreaterThan(0);
        expect(c.byStratum.hard).toBeGreaterThan(0);
      }
      expect(clusters.filter((c) => !c.tooSmall).length).toBeGreaterThan(0);
      expect(done.cases).toBe(clusters.reduce((s, c) => s + c.cases, 0));
      expect(done.tooSmall).toBe(clusters.filter((c) => c.tooSmall).length);
    });

    it("gives the same eval set for the same seed", async () => {
      await sample({ seed: 5 });
      const first = caseKeys();
      await sample({ seed: 5 });
      expect(caseKeys()).toEqual(first);
    });

    it("keeps pinned cases and never re-picks excluded ones", async () => {
      await sample();
      const [a, b] = db.select().from(evalCases).orderBy(asc(evalCases.rank)).all();
      if (!a || !b) throw new Error("expected cases");
      setCaseFlags(db, "p1", a.id, { pinned: true });
      setCaseFlags(db, "p1", b.id, { excluded: true });

      await sample({ seed: 99 });
      const after = db.select().from(evalCases).all();
      expect(after.find((c) => c.id === a.id)).toMatchObject({
        pinned: true,
        recordId: a.recordId,
      });
      const forB = after.filter((c) => c.recordId === b.recordId);
      expect(forB).toEqual([expect.objectContaining({ id: b.id, excluded: true })]);
      expect(() => setCaseFlags(db, "p1", "nope", { pinned: true })).toThrow("not found");
    });

    it("exports non-excluded cases that round-trip through the schema", async () => {
      await sample();
      const [first] = db.select().from(evalCases).all();
      if (!first) throw new Error("expected cases");
      setCaseFlags(db, "p1", first.id, { excluded: true });
      const lines = exportEvalSet(db, "p1");
      const active = db.select().from(evalCases).where(eq(evalCases.excluded, false)).all();
      expect(lines).toHaveLength(active.length);
      expect(lines.map((l) => l.id)).not.toContain(first.id);
      expect(parseEvalSetJsonl(toJsonl(lines))).toEqual(lines);
    });

    it("moves eval cases along when clusters are merged", async () => {
      await sample();
      const [a, b] = getEvalSet(db, "p1").clusters;
      if (!a || !b) throw new Error("expected clusters");
      const total = db.select().from(evalCases).all().length;
      mergeClusters(db, "p1", b.clusterId, a.clusterId);
      expect(db.select().from(evalCases).all()).toHaveLength(total);
      expect(
        db
          .select()
          .from(evalCases)
          .where(and(eq(evalCases.clusterId, b.clusterId)))
          .all(),
      ).toHaveLength(0);
    });
  });
});
