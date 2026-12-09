import type { ModelConfig } from "@/core/models/resolve";

/**
 * The incumbent (the model in your logs) and the cheaper candidates to test.
 *
 * Prices are NOT set here. Run `pnpm models:sync` to pull them from the
 * RouterPlus catalog into src/generated/model-catalog.json. Every `id` below
 * must exist in that catalog.
 *
 * TODO(human): pick exactly one incumbent and the candidates from the synced
 * catalog. Do not invent model IDs.
 */
export const models: ModelConfig[] = [];
