import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { clusterPoints } from "@/core/cluster/select";
import { normaliseLine } from "@/core/ingest/normalise";
import { detectSyntheticTask } from "@/core/mock/oracle";
import { combineVectors, embedUnique, textsToEmbed } from "./embedder";
import { buildEmbedTexts } from "./text";
import { createTransformersEmbedder } from "./transformers";

const MODEL = "Xenova/all-MiniLM-L6-v2";
const CACHE = "data/models-cache";
const cached = existsSync(`${CACHE}/${MODEL}/onnx/model.onnx`);

// Runs the real local model only when it is already downloaded (by `pnpm worker`
// or a first cluster job). Downloads are disabled, so tests never hit the network.
describe.skipIf(!cached)("real embedding model on the 4-group fixture", () => {
  it("recovers 4 clusters with at least 90% purity, reproducibly", async () => {
    const embedder = await createTransformersEmbedder(MODEL, CACHE, { allowDownload: false });
    const records = readFileSync("fixtures/logs/four-groups.jsonl", "utf8")
      .trim()
      .split("\n")
      .map((line) => normaliseLine(line));
    const texts = records.map((r) => buildEmbedTexts(r.request));
    const embedAll = async () => {
      const vectors = await embedUnique(textsToEmbed(texts), embedder);
      return texts.map((t) =>
        combineVectors(
          t.context ? (vectors.get(t.context) ?? null) : null,
          vectors.get(t.query) as Float32Array,
        ),
      );
    };
    const points = await embedAll();

    const result = clusterPoints(points);
    expect(result.clusters).toHaveLength(4);
    const truth = records.map((r) => detectSyntheticTask(r.request.messages));
    let correct = 0;
    for (const c of result.clusters) {
      const counts = new Map<string, number>();
      result.assignments.forEach((a, i) => {
        if (a === c.index) counts.set(String(truth[i]), (counts.get(String(truth[i])) ?? 0) + 1);
      });
      correct += Math.max(...counts.values());
    }
    expect(correct / records.length).toBeGreaterThanOrEqual(0.9);
    // Embedding again from scratch gives the same clusters.
    expect(clusterPoints(await embedAll()).assignments).toEqual(result.assignments);
  }, 60_000);
});
