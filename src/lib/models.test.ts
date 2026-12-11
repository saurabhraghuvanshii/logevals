import { describe, expect, it } from "vitest";
import { directModelRules } from "../../models.direct.config";
import { loadModelProfile } from "./models";

describe("direct model profile", () => {
  const profile = loadModelProfile("direct");

  it("has one incumbent and candidates, all with list prices", () => {
    expect(profile.catalog.source).toMatch(/^anthropic: list prices/);
    expect(profile.incumbent?.id).toBe("claude-fable-5-1");
    expect(profile.candidates.length).toBeGreaterThan(0);
    for (const m of profile.models) {
      expect(m.inputPricePerMTok, m.id).toBeGreaterThan(0);
      expect(m.outputPricePerMTok, m.id).toBeGreaterThan(0);
    }
  });

  it("has API rules for every model, and a price for every model with rules", () => {
    for (const m of profile.models) expect(directModelRules[m.id], m.id).toBeDefined();
    const priced = new Set(profile.catalog.models.map((m) => m.id));
    for (const id of Object.keys(directModelRules)) expect(priced.has(id), id).toBe(true);
  });
});
