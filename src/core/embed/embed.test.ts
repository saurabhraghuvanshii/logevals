import { describe, expect, it } from "vitest";
import { dot } from "@/core/cluster/vectors";
import { fakeEmbedder } from "@/test/fakeEmbedder";
import { blobToVector, vectorToBlob } from "./blob";
import { combineVectors, embedUnique, textsToEmbed, type Embedder } from "./embedder";
import { buildEmbedTexts, MAX_EMBED_CHARS } from "./text";

const tool = (name: string) => ({ type: "function" as const, function: { name } });

describe("buildEmbedTexts", () => {
  it("puts the system prompt and sorted tool names in context, the last user turn in query", () => {
    const texts = buildEmbedTexts({
      messages: [
        { role: "system", content: "You are a  support\nagent." },
        { role: "user", content: "first" },
        { role: "assistant", content: "ok" },
        { role: "user", content: "second question" },
      ],
      tools: [tool("track"), tool("cancel")],
    });
    expect(texts).toEqual({
      context: "You are a support agent. Tools: cancel, track",
      query: "second question",
    });
  });

  it("has no context without a system prompt or tools, and truncates long text", () => {
    const texts = buildEmbedTexts({ messages: [{ role: "user", content: "x".repeat(5000) }] });
    expect(texts.context).toBeNull();
    expect(texts.query).toHaveLength(MAX_EMBED_CHARS);
  });

  it("lists texts to embed with context first", () => {
    expect(
      textsToEmbed([
        { context: "c", query: "q" },
        { context: null, query: "r" },
      ]),
    ).toEqual(["c", "q", "r"]);
  });
});

describe("embedUnique", () => {
  it("embeds each distinct text once, in batches sorted by length then text", async () => {
    const embedder = fakeEmbedder();
    const progress: [number, number][] = [];
    const out = await embedUnique(["ccc", "b", "ccc", "a", "b"], embedder, {
      batchSize: 2,
      onBatch: (done, total) => progress.push([done, total]),
    });
    expect(embedder.calls).toEqual([["a", "b"], ["ccc"]]);
    expect([...out.keys()].sort()).toEqual(["a", "b", "ccc"]);
    expect(progress).toEqual([
      [2, 3],
      [3, 3],
    ]);
  });

  it("fails loudly when the embedder returns the wrong number of vectors", async () => {
    const broken: Embedder = { model: "broken", embed: async () => [] };
    await expect(embedUnique(["a"], broken)).rejects.toThrow("0 vectors for 1 texts");
  });
});

describe("combineVectors", () => {
  const unit = (...xs: number[]) => Float32Array.from(xs);

  it("returns a unit vector weighted towards the context", () => {
    const v = combineVectors(unit(1, 0), unit(0, 1), 0.6);
    expect(dot(v, v)).toBeCloseTo(1, 6);
    expect(v[0]).toBeGreaterThan(v[1] as number);
  });

  it("uses the query alone when there is no context", () => {
    expect(Array.from(combineVectors(null, unit(0, 2)))).toEqual([0, 1]);
  });
});

describe("vector blobs", () => {
  it("round-trips through a Buffer", () => {
    const v = Float32Array.from([0.5, -1.25, 3]);
    const blob = vectorToBlob(v);
    expect(blob.byteLength).toBe(12);
    expect(Array.from(blobToVector(blob))).toEqual([0.5, -1.25, 3]);
  });

  it("rejects a blob that is not whole floats", () => {
    expect(() => blobToVector(new Uint8Array(5))).toThrow("multiple of 4");
  });
});
