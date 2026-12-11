import { describe, expect, it } from "vitest";
import { createRng } from "@/core/random";
import { runKmeans } from "./kmeans";
import { mergeCentroids, mergePositions } from "./merge";
import { pca2d, projectPoint } from "./pca";
import {
  chooseK,
  clusterPoints,
  countTaskKinds,
  majorityTaskKind,
  mergeSmallClusters,
  nearestToCentroid,
} from "./select";
import { distanceMatrix, silhouetteScore } from "./silhouette";

/** `perGroup` noisy points around each of `centres` (8 dims). Labels are the true group. */
function blobs(centres: number, perGroup: number, seed = 1, spread = 0.05) {
  const rng = createRng(seed);
  const points: Float32Array[] = [];
  const labels: number[] = [];
  for (let i = 0; i < perGroup; i++) {
    for (let c = 0; c < centres; c++) {
      const p = new Float32Array(8);
      p[c] = 1;
      for (let d = 0; d < 8; d++) p[d] = (p[d] as number) + (rng() - 0.5) * spread;
      points.push(p);
      labels.push(c);
    }
  }
  return { points, labels };
}

/** Share of points whose cluster's majority true label matches their own. */
function purity(assignments: readonly number[], truth: readonly number[]): number {
  const byCluster = new Map<number, number[]>();
  assignments.forEach((a, i) =>
    byCluster.set(a, [...(byCluster.get(a) ?? []), truth[i] as number]),
  );
  let correct = 0;
  for (const labels of byCluster.values()) {
    const counts = new Map<number, number>();
    for (const l of labels) counts.set(l, (counts.get(l) ?? 0) + 1);
    correct += Math.max(...counts.values());
  }
  return correct / assignments.length;
}

describe("silhouette", () => {
  it("is near 1 for tight separate groups and 0 for one cluster", () => {
    const { points, labels } = blobs(2, 20);
    const d = distanceMatrix(points);
    expect(silhouetteScore(d, labels)).toBeGreaterThan(0.9);
    expect(
      silhouetteScore(
        d,
        labels.map(() => 0),
      ),
    ).toBe(0);
  });

  it("matches a hand-computed value", () => {
    // 1D points 0, 1 | 5: a(0)=1, b(0)=5 -> 0.8; a(1)=1, b(1)=4 -> 0.75; singleton -> 0.
    const d = distanceMatrix([[0], [1], [5]]);
    expect(silhouetteScore(d, [0, 0, 1])).toBeCloseTo((0.8 + 0.75 + 0) / 3, 10);
  });
});

describe("k-means", () => {
  it("gives identical assignments for the same input and seed", () => {
    const { points } = blobs(4, 30);
    expect(runKmeans(points, 4, 7).assignments).toEqual(runKmeans(points, 4, 7).assignments);
  });

  it("refuses more clusters than points", () => {
    expect(() => runKmeans([[0], [1]], 3)).toThrow("Cannot make 3 clusters from 2 points");
  });
});

describe("chooseK and clusterPoints", () => {
  it("recovers 4 obvious groups with full purity and shares that sum to 1", () => {
    const { points, labels } = blobs(4, 50);
    const result = clusterPoints(points, { seed: 3 });
    expect(result.chosenK).toBe(4);
    expect(result.clusters).toHaveLength(4);
    expect(purity(result.assignments, labels)).toBe(1);
    expect(result.clusters.reduce((s, c) => s + c.trafficShare, 0)).toBeCloseTo(1, 10);
    expect(Object.keys(result.silhouetteByK).map(Number)).toEqual([
      2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
    ]);
  });

  it("is reproducible", () => {
    const { points } = blobs(5, 40, 9, 0.3);
    expect(clusterPoints(points, { seed: 5 })).toEqual(clusterPoints(points, { seed: 5 }));
  });

  it("chooses k on a sample when there are many points", () => {
    const { points } = blobs(3, 400);
    expect(chooseK(points, { selectionSample: 300, silhouetteSample: 100 }).k).toBe(3);
  });

  it("returns one cluster when there are too few points to compare", () => {
    const result = clusterPoints([[1, 0]], {});
    expect(result.chosenK).toBe(1);
    expect(result.clusters).toEqual([
      { index: 0, size: 1, trafficShare: 1, centroid: Float32Array.from([1, 0]) },
    ]);
  });
});

describe("mergeSmallClusters", () => {
  it("merges clusters under the share threshold into the nearest centroid, largest first", () => {
    // Cluster 2 (one point at x=9) is nearest cluster 1 (x=10); cluster 0 is at x=0.
    const points = [[0], [0], [0], [0], [10], [10], [10], [9]];
    const out = mergeSmallClusters(points, [0, 0, 0, 0, 1, 1, 1, 2], 0.2);
    expect(out.assignments).toEqual([0, 0, 0, 0, 1, 1, 1, 1]);
    expect(out.clusters.map((c) => [c.size, c.trafficShare])).toEqual([
      [4, 0.5],
      [4, 0.5],
    ]);
    expect(Array.from(out.clusters[1]?.centroid ?? [])).toEqual([9.75]);
  });

  it("keeps everything when no cluster is tiny, renumbered by size", () => {
    const out = mergeSmallClusters([[0], [5], [5]], [3, 1, 1], 0.02);
    expect(out.assignments).toEqual([1, 0, 0]);
  });
});

describe("cluster helpers", () => {
  it("picks the majority task kind, breaking ties by the task kind order", () => {
    expect(majorityTaskKind(countTaskKinds(["chat", "extraction", "extraction"]))).toBe(
      "extraction",
    );
    expect(majorityTaskKind(countTaskKinds(["tool_call", "chat"]))).toBe("chat");
    expect(majorityTaskKind(new Map())).toBe("other");
  });

  it("finds the members nearest a centroid", () => {
    const points = [[0], [3], [1], [2]];
    expect(nearestToCentroid(points, [0, 1, 2, 3], [0], 2)).toEqual([0, 2]);
  });

  it("merges centroids and positions by size", () => {
    expect(
      Array.from(mergeCentroids({ centroid: [0, 0], size: 1 }, { centroid: [4, 8], size: 3 })),
    ).toEqual([3, 6]);
    expect(mergePositions({ x: 0, y: 0, size: 1 }, { x: 4, y: 4, size: 1 })).toEqual({
      x: 2,
      y: 2,
    });
    expect(mergePositions({ x: null, y: 0, size: 1 }, { x: 4, y: 4, size: 1 })).toEqual({
      x: null,
      y: null,
    });
  });
});

describe("pca2d", () => {
  it("is deterministic and keeps separated groups apart", () => {
    const { points, labels } = blobs(3, 30);
    const a = pca2d(points);
    expect(pca2d(points).coords).toEqual(a.coords);
    const centre = (g: number) => {
      const own = a.coords.filter((_, i) => labels[i] === g);
      return [
        own.reduce((s, p) => s + p[0], 0) / own.length,
        own.reduce((s, p) => s + p[1], 0) / own.length,
      ];
    };
    const [c0, c1] = [centre(0), centre(1)];
    expect(Math.hypot((c0[0] ?? 0) - (c1[0] ?? 0), (c0[1] ?? 0) - (c1[1] ?? 0))).toBeGreaterThan(
      0.5,
    );
    expect(projectPoint(a, points[0] as Float32Array)).toEqual(a.coords[0]);
  });
});
