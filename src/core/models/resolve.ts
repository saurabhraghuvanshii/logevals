import type { CatalogModel, ModelCatalog } from "./catalog";

export type ModelRole = "incumbent" | "candidate";

/** A model the human picked in `models.config.ts`. Prices come from the catalog. */
export type ModelConfig = {
  id: string;
  label: string;
  role: ModelRole;
  supportsTools: boolean;
  supportsJsonMode: boolean;
};

export type ProviderPrice = {
  providerId: string;
  providerName: string;
  inputPricePerMTok: number | null;
  outputPricePerMTok: number | null;
  promptLogging: string | null;
};

export type ResolvedModel = ModelConfig & {
  /** Model-level list price from the catalog. `null` means unknown, never a guess. */
  inputPricePerMTok: number | null;
  cachedInputPricePerMTok: number | null;
  outputPricePerMTok: number | null;
  contextLength: number | null;
  maxOutputTokens: number | null;
  providers: ProviderPrice[];
  pricesAsOf: string;
};

export class UnknownModelError extends Error {
  override readonly name = "UnknownModelError";
  constructor(readonly modelIds: readonly string[]) {
    super(
      `Not in the synced model catalog: ${modelIds.join(", ")}. Run \`pnpm models:sync\` or fix models.config.ts.`,
    );
  }
}

export class ModelConfigError extends Error {
  override readonly name = "ModelConfigError";
}

function toPrice(value: string | undefined): number | null {
  if (value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function resolveOne(config: ModelConfig, model: CatalogModel, pricesAsOf: string): ResolvedModel {
  const pricing = model.pricing_usd_per_million;
  return {
    ...config,
    inputPricePerMTok: toPrice(pricing?.prompt),
    cachedInputPricePerMTok: toPrice(pricing?.cached_prompt),
    outputPricePerMTok: toPrice(pricing?.completion),
    contextLength: model.context_length ?? null,
    maxOutputTokens: model.max_output_tokens ?? null,
    providers: model.providers.map((p) => ({
      providerId: p.id,
      providerName: p.name,
      inputPricePerMTok: toPrice(p.pricing_usd_per_million?.prompt),
      outputPricePerMTok: toPrice(p.pricing_usd_per_million?.completion),
      promptLogging: p.prompt_logging ?? null,
    })),
    pricesAsOf,
  };
}

/** Joins the human-picked models with catalog prices. Fails on unknown IDs or a bad role mix. */
export function resolveModels(
  configs: readonly ModelConfig[],
  catalog: ModelCatalog,
): ResolvedModel[] {
  const ids = configs.map((c) => c.id);
  const duplicates = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (duplicates.length > 0) {
    throw new ModelConfigError(
      `Duplicate model IDs in models.config.ts: ${[...new Set(duplicates)].join(", ")}`,
    );
  }
  const incumbents = configs.filter((c) => c.role === "incumbent").length;
  if (configs.length > 0 && incumbents !== 1) {
    throw new ModelConfigError(`models.config.ts needs exactly one incumbent, found ${incumbents}`);
  }
  const byId = new Map(catalog.models.map((m) => [m.id, m]));
  const missing = ids.filter((id) => !byId.has(id));
  if (missing.length > 0) throw new UnknownModelError(missing);
  return configs.map((c) => {
    const model = byId.get(c.id);
    if (!model) throw new UnknownModelError([c.id]);
    return resolveOne(c, model, catalog.syncedAt);
  });
}
