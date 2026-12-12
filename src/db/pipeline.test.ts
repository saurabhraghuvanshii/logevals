import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { navSteps, nextStepHref } from "@/lib/steps";
import { testDb } from "@/test/db";
import { runMockPipeline } from "@/test/pipeline";
import type { Db } from "./client";
import {
  ensureShareToken,
  getProjectOverview,
  listProjectSummaries,
  reopenStoppedRun,
  revokeShareToken,
  runIdForShareToken,
} from "./pipeline";
import { jobs, projects, runs } from "./schema";
import { clusterExamples, evalCasePrompts, getCaseDetail, scatterPoints, snippet } from "./views";
import { listScores } from "./scores";
import { enqueueJob } from "@/worker/queue";

let db: Db;
let close: () => void;
beforeEach(() => ({ db, close } = testDb()));
afterEach(() => close());

describe("project overview", () => {
  it("walks the steps from empty to report", async () => {
    db.insert(projects).values({ id: "empty", name: "Empty" }).run();
    const empty = getProjectOverview(db, "empty");
    if (!empty) throw new Error("missing");
    expect(empty.steps).toEqual({
      upload: "todo",
      clusters: "todo",
      evalSet: "todo",
      run: "todo",
      report: "todo",
    });
    expect(nextStepHref(empty)).toBe("/projects/empty/upload");

    const { projectId, runId } = await runMockPipeline(db);
    const o = getProjectOverview(db, projectId);
    if (!o) throw new Error("missing");
    expect(o.steps).toEqual({
      upload: "done",
      clusters: "done",
      evalSet: "done",
      run: "done",
      report: "done",
    });
    expect(o.counts.records).toBeGreaterThan(0);
    expect(nextStepHref(o)).toBe(`/projects/p1/runs/${runId}/report`);
    expect(navSteps(o).map((s) => s.href)).toEqual([
      "/projects/p1/upload",
      "/projects/p1/clusters",
      "/projects/p1/eval-set",
      `/projects/p1/runs/${runId}`,
      `/projects/p1/runs/${runId}/report`,
    ]);
    expect(getProjectOverview(db, "nope")).toBeNull();
    expect(listProjectSummaries(db).find((p) => p.id === "p1")).toMatchObject({ runs: 1 });
  });

  it("shows a step as running while its latest job is queued, and failed when it failed", () => {
    db.insert(projects).values({ id: "p", name: "P" }).run();
    const jobId = enqueueJob(db, "ingest", { projectId: "p", filePath: "x" });
    enqueueJob(db, "ingest", { projectId: "other", filePath: "x" });
    const o = getProjectOverview(db, "p");
    expect(o?.steps.upload).toBe("running");
    expect(o?.jobs.ingest?.id).toBe(jobId);
    db.update(jobs).set({ status: "failed", error: "boom" }).where(eq(jobs.id, jobId)).run();
    expect(getProjectOverview(db, "p")?.steps.upload).toBe("failed");
  });
});

describe("run controls", () => {
  it("resumes only paused or failed runs, and makes one share token", async () => {
    const { runId } = await runMockPipeline(db);
    expect(reopenStoppedRun(db, runId)).toBe(false); // done
    db.update(runs).set({ status: "cancelled" }).where(eq(runs.id, runId)).run();
    expect(reopenStoppedRun(db, runId)).toBe(true);
    expect(db.select().from(runs).where(eq(runs.id, runId)).get()?.status).toBe("queued");

    const token = ensureShareToken(db, runId);
    expect(token).toMatch(/^[\w-]{24}$/);
    expect(ensureShareToken(db, runId)).toBe(token);
    expect(runIdForShareToken(db, token ?? "")).toBe(runId);
    expect(revokeShareToken(db, runId)).toBe(true);
    expect(runIdForShareToken(db, token ?? "")).toBeNull();
    expect(ensureShareToken(db, "missing")).toBeNull();
  });
});

describe("page views", () => {
  it("returns shortened prompts, scatter points and one case with both answers", async () => {
    const { projectId, runId } = await runMockPipeline(db);
    const examples = clusterExamples(db, projectId);
    expect(examples.size).toBeGreaterThan(0);
    for (const list of examples.values()) {
      expect(list.length).toBeLessThanOrEqual(3);
      expect(list.every((s) => s.length <= 160)).toBe(true);
    }
    expect(scatterPoints(db, projectId, 10).length).toBeLessThanOrEqual(10);
    expect(evalCasePrompts(db, projectId).size).toBeGreaterThan(0);

    const [first] = listScores(db, runId);
    if (!first) throw new Error("no scores");
    const detail = getCaseDetail(db, runId, first.id);
    expect(detail).toMatchObject({
      projectId,
      evalCaseId: first.evalCaseId,
      modelId: first.modelId,
    });
    expect(detail?.request.messages.length).toBeGreaterThan(0);
    expect(getCaseDetail(db, "other-run", first.id)).toBeNull();
  });

  it("snips long text on a word-agnostic boundary", () => {
    expect(snippet("a\n  b")).toBe("a b");
    expect(snippet("x".repeat(200), 10)).toBe(`${"x".repeat(9)}…`);
  });
});
