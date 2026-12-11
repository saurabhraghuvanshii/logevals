import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { modelCatalogSchema, type ModelCatalog } from "@/core/models/catalog";
import { resolveModels, type ModelConfig, type ResolvedModel } from "@/core/models/resolve";
import { models as realModels } from "../../models.config";
import { directModels } from "../../models.direct.config";
import { mockModels } from "../../models.mock.config";

export type ModelProfileName = "real" | "mock" | "direct";

export type ModelProfile = {
  name: ModelProfileName;
  catalog: ModelCatalog;
  models: ResolvedModel[];
  incumbent: ResolvedModel | null;
  candidates: ResolvedModel[];
};

const SOURCES: Record<ModelProfileName, { catalogPath: string; configs: ModelConfig[] }> = {
  real: { catalogPath: "src/generated/model-catalog.json", configs: realModels },
  mock: { catalogPath: "fixtures/mock-catalog.json", configs: mockModels },
  direct: { catalogPath: "catalogs/anthropic.json", configs: directModels },
};

const cache = new Map<ModelProfileName, ModelProfile>();

/** The chosen models with catalog prices. Profiles are never mixed. */
export function loadModelProfile(name: ModelProfileName): ModelProfile {
  const hit = cache.get(name);
  if (hit) return hit;
  const source = SOURCES[name];
  const catalog = modelCatalogSchema.parse(
    JSON.parse(readFileSync(resolve(source.catalogPath), "utf8")),
  );
  const models = resolveModels(source.configs, catalog);
  const profile = {
    name,
    catalog,
    models,
    incumbent: models.find((m) => m.role === "incumbent") ?? null,
    candidates: models.filter((m) => m.role === "candidate"),
  };
  cache.set(name, profile);
  return profile;
}
