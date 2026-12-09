import { z } from "zod";

/** USD per 1M tokens, sent by RouterPlus as decimal strings to keep precision. */
const decimalString = z.string().regex(/^\d+(\.\d+)?$/, "must be a decimal string");

export const pricingSchema = z.object({
  prompt: decimalString.optional(),
  cached_prompt: decimalString.optional(),
  cache_write: decimalString.optional(),
  completion: decimalString.optional(),
});

export const catalogProviderSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  prompt_logging: z.string().optional(),
  pricing_usd_per_million: pricingSchema.optional(),
  price_effective_from: z.string().optional(),
});

export const catalogModelSchema = z.object({
  id: z.string().min(1),
  display_name: z.string(),
  output_modalities: z.array(z.string()),
  context_length: z.number().int().positive().nullable().optional(),
  max_output_tokens: z.number().int().positive().nullable().optional(),
  pricing_usd_per_million: pricingSchema.optional(),
  providers: z.array(catalogProviderSchema).default([]),
});

/** Shape of the public RouterPlus `models.json` (only the fields we use). */
export const rawCatalogSchema = z.object({
  models: z.array(catalogModelSchema),
});

export const modelCatalogSchema = z.object({
  source: z.string(),
  syncedAt: z.iso.datetime(),
  models: z.array(catalogModelSchema),
});

export type CatalogModel = z.infer<typeof catalogModelSchema>;
export type ModelCatalog = z.infer<typeof modelCatalogSchema>;

/** Keeps text models only; drops fields we do not use. */
export function buildCatalog(raw: unknown, source: string, syncedAt: Date): ModelCatalog {
  const parsed = rawCatalogSchema.parse(raw);
  return {
    source,
    syncedAt: syncedAt.toISOString(),
    models: parsed.models
      .filter((m) => m.output_modalities.includes("text"))
      .sort((a, b) => a.id.localeCompare(b.id)),
  };
}
