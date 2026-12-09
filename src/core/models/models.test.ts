import { describe, expect, it } from "vitest";
import { rawCatalog } from "./__fixtures__/raw-catalog";
import { buildCatalog, modelCatalogSchema } from "./catalog";
import { ModelConfigError, resolveModels, UnknownModelError, type ModelConfig } from "./resolve";

const catalog = buildCatalog(
  rawCatalog,
  "https://catalog.example.test",
  new Date("2026-12-09T00:00:00Z"),
);

const incumbent: ModelConfig = {
  id: "lab/big-model",
  label: "Big",
  role: "incumbent",
  supportsTools: true,
  supportsJsonMode: true,
};
const candidate: ModelConfig = {
  ...incumbent,
  id: "lab/small-model",
  label: "Small",
  role: "candidate",
};

describe("buildCatalog", () => {
  it("keeps text models only, sorted, and round-trips its schema", () => {
    expect(catalog.models.map((m) => m.id)).toEqual([
      "lab/big-model",
      "lab/no-price",
      "lab/small-model",
    ]);
    expect(modelCatalogSchema.parse(JSON.parse(JSON.stringify(catalog)))).toEqual(catalog);
  });

  it("rejects non-decimal prices", () => {
    const bad = {
      models: [{ ...rawCatalog.models[0], pricing_usd_per_million: { prompt: "$3" } }],
    };
    expect(() => buildCatalog(bad, "x", new Date())).toThrow();
  });
});

describe("resolveModels", () => {
  it("joins config with catalog prices and providers", () => {
    const [big, small] = resolveModels([incumbent, candidate], catalog);
    expect(big).toMatchObject({
      inputPricePerMTok: 3,
      cachedInputPricePerMTok: 0.3,
      outputPricePerMTok: 15,
      contextLength: 200000,
    });
    expect(small?.providers).toEqual([
      {
        providerId: "p1-chat",
        providerName: "P1",
        inputPricePerMTok: 0.3,
        outputPricePerMTok: 1.2,
        promptLogging: "none",
      },
      {
        providerId: "p2-chat",
        providerName: "P2",
        inputPricePerMTok: 0.09,
        outputPricePerMTok: 0.3,
        promptLogging: "retained",
      },
    ]);
    expect(small?.pricesAsOf).toBe("2026-12-09T00:00:00.000Z");
  });

  it("keeps missing prices as null", () => {
    const [, noPrice] = resolveModels([incumbent, { ...candidate, id: "lab/no-price" }], catalog);
    expect(noPrice).toMatchObject({
      inputPricePerMTok: null,
      outputPricePerMTok: null,
      contextLength: null,
    });
  });

  it("fails on IDs that are not in the catalog", () => {
    expect(() => resolveModels([incumbent, { ...candidate, id: "made/up" }], catalog)).toThrow(
      UnknownModelError,
    );
  });

  it("needs exactly one incumbent and no duplicates", () => {
    expect(() => resolveModels([candidate], catalog)).toThrow(ModelConfigError);
    expect(() => resolveModels([incumbent, incumbent], catalog)).toThrow(/Duplicate/);
  });

  it("accepts an empty config", () => {
    expect(resolveModels([], catalog)).toEqual([]);
  });
});
