import { asc, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ChatComplete } from "@/core/cluster/label";
import { detectSyntheticTask } from "@/core/mock/oracle";
import {
  COOKING_SYSTEM,
  INVOICE_SYSTEM,
  ORDERS_SYSTEM,
  TRIAGE_SYSTEM,
} from "@/core/mock/synthetic";
import type { Db } from "@/db/client";
import { listClusters, mergeClusters, renameCluster } from "@/db/clusters";
import { clusters, embeddings, logRecords, projects } from "@/db/schema";
import { fakeEmbedder } from "@/test/fakeEmbedder";
import { testContext, testDb } from "@/test/db";
import { createClusterJob, type ClusterDeps } from "./cluster";
import { ingestJob } from "./ingest";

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

const namer: ChatComplete = async (messages) => {
  const user = messages.at(-1)?.content ?? "";
  const label = user.includes("ShopKart") ? "Order support" : "Some task";
  return JSON.stringify({ label, description: "Synthetic test label." });
};

function deps(overrides: Partial<ClusterDeps> = {}) {
  const embedder = fakeEmbedder();
  return {
    embedder,
    deps: {
      embeddingModel: embedder.model,
      loadEmbedder: async () => embedder,
      complete: namer,
      ...overrides,
    } satisfies ClusterDeps,
  };
}

async function run(d: ClusterDeps, payload: unknown = { projectId: "p1" }) {
  const progress: unknown[] = [];
  await createClusterJob(() => d)(fakeJob("cluster", payload), testContext(db, progress));
  return progress;
}

function assignments() {
  return db
    .select({ id: logRecords.id, clusterId: logRecords.clusterId, request: logRecords.request })
    .from(logRecords)
    .orderBy(asc(logRecords.id))
    .all();
}

describe("cluster job", () => {
  beforeEach(async () => {
    db.insert(projects).values({ id: "p1", name: "test" }).run();
    await ingestJob(
      fakeJob("ingest", { projectId: "p1", filePath: "fixtures/logs/four-groups.jsonl" }),
      testContext(db),
    );
  });

  it("recovers the 4 synthetic task types with at least 90% purity", async () => {
    const { deps: d } = deps();
    const progress = await run(d);

    const rows = assignments();
    const byCluster = new Map<string, string[]>();
    for (const r of rows) {
      expect(r.clusterId).not.toBeNull();
      const truth = detectSyntheticTask(r.request.messages) ?? "unknown";
      byCluster.set(r.clusterId ?? "", [...(byCluster.get(r.clusterId ?? "") ?? []), truth]);
    }
    expect(byCluster.size).toBe(4);
    let correct = 0;
    for (const truths of byCluster.values()) {
      const counts = new Map<string, number>();
      for (const t of truths) counts.set(t, (counts.get(t) ?? 0) + 1);
      correct += Math.max(...counts.values());
    }
    expect(correct / rows.length).toBeGreaterThanOrEqual(0.9);

    const list = listClusters(db, "p1");
    expect(list.reduce((s, c) => s + c.trafficShare, 0)).toBeCloseTo(1, 10);
    expect(list.reduce((s, c) => s + c.size, 0)).toBe(rows.length);
    for (const c of list) {
      expect(c.label).not.toBe("");
      expect(c.description).not.toBe("");
      expect(c.labelSource).toBe("model");
    }
    expect(list.map((c) => c.label)).toContain("Order support");
    expect(list.find((c) => c.label === "Order support")?.taskKind).toBe("tool_call");
    expect(progress.at(-1)).toMatchObject({ stage: "done", clusters: 4, labelFallbacks: 0 });
    expect(progress).toContainEqual(expect.objectContaining({ stage: "embedding" }));
    expect(progress).toContainEqual(expect.objectContaining({ stage: "labelling" }));
  });

  it("gives the same assignments for the same input and seed", async () => {
    const { deps: d } = deps();
    await run(d);
    const first = assignments().map(
      (r) => listClusters(db, "p1").find((c) => c.id === r.clusterId)?.ordinal,
    );
    await run(d);
    const second = assignments().map(
      (r) => listClusters(db, "p1").find((c) => c.id === r.clusterId)?.ordinal,
    );
    expect(second).toEqual(first);
  });

  it("embeds each system prompt once and reuses vectors on a re-run", async () => {
    const { deps: d, embedder } = deps();
    await run(d);
    const embedded = embedder.calls.flat();
    for (const system of [TRIAGE_SYSTEM, INVOICE_SYSTEM, ORDERS_SYSTEM, COOKING_SYSTEM]) {
      expect(embedded.filter((t) => t.startsWith(system))).toHaveLength(1);
    }
    const callsAfterFirst = embedder.calls.length;
    const progress = await run(d);
    expect(embedder.calls.length).toBe(callsAfterFirst);
    expect(progress.at(-1)).toMatchObject({ embedded: 0 });
    const withXY = db
      .select()
      .from(embeddings)
      .all()
      .filter((e) => e.x !== null && e.y !== null);
    expect(withXY).toHaveLength(assignments().length);
  });

  it("falls back to Cluster N when the labeller is unreachable, and still finishes", async () => {
    const { deps: d } = deps({
      complete: async () => {
        throw Object.assign(new Error("no credit"), { name: "RateLimitError" });
      },
    });
    const progress = await run(d);
    const labels = listClusters(db, "p1")
      .map((c) => c.label)
      .sort();
    expect(labels).toEqual(["Cluster 1", "Cluster 2", "Cluster 3", "Cluster 4"]);
    expect(progress.at(-1)).toMatchObject({ labelFallbacks: 4 });
  });

  it("supports manual rename and merge", async () => {
    const { deps: d } = deps();
    await run(d);
    const [a, b] = listClusters(db, "p1");
    if (!a || !b) throw new Error("expected clusters");

    renameCluster(db, "p1", a.id, { label: "Refund triage" });
    expect(listClusters(db, "p1").find((c) => c.id === a.id)).toMatchObject({
      label: "Refund triage",
      labelSource: "manual",
    });

    mergeClusters(db, "p1", b.id, a.id);
    const after = listClusters(db, "p1");
    expect(after).toHaveLength(3);
    expect(after.find((c) => c.id === a.id)?.size).toBe(a.size + b.size);
    expect(after.reduce((s, c) => s + c.trafficShare, 0)).toBeCloseTo(1, 10);
    expect(db.select().from(logRecords).where(eq(logRecords.clusterId, b.id)).all()).toHaveLength(
      0,
    );
    expect(() => mergeClusters(db, "p1", b.id, a.id)).toThrow("not found");
    expect(() => renameCluster(db, "other", a.id, { label: "x" })).toThrow("not found");
  });

  it("fails loudly for an unknown project", async () => {
    const { deps: d } = deps();
    await expect(run(d, { projectId: "nope" })).rejects.toThrow("Project nope not found");
    expect(db.select().from(clusters).all()).toHaveLength(0);
  });
});
