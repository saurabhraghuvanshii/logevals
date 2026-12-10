import { describe, expect, it } from "vitest";
import { createRng, hashString, pick, randInt, shuffle } from "./random";

describe("random", () => {
  it("is deterministic per seed and stays in [0, 1)", () => {
    const a = createRng(42);
    const b = createRng(42);
    const seqA = Array.from({ length: 100 }, a);
    expect(seqA).toEqual(Array.from({ length: 100 }, b));
    expect(seqA.every((x) => x >= 0 && x < 1)).toBe(true);
    expect(createRng(43)()).not.toBe(createRng(42)());
  });

  it("helpers respect bounds and keep elements", () => {
    const rng = createRng(1);
    for (let i = 0; i < 200; i++) {
      const n = randInt(rng, 3, 5);
      expect(n).toBeGreaterThanOrEqual(3);
      expect(n).toBeLessThanOrEqual(5);
    }
    expect(["x"]).toContain(pick(rng, ["x"]));
    expect(() => pick(rng, [])).toThrow();
    expect(shuffle(rng, [1, 2, 3, 4]).sort()).toEqual([1, 2, 3, 4]);
  });

  it("hashString is stable", () => {
    expect(hashString("abc")).toBe(hashString("abc"));
    expect(hashString("abc")).not.toBe(hashString("abd"));
  });
});
