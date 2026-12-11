import type { ReplayUsage } from "./types";

export type Prices = { inputPricePerMTok: number | null; outputPricePerMTok: number | null };

/** Allowed relative gap between `usage.cost` and the catalog cost before a replay is flagged. */
export const COST_MISMATCH_TOLERANCE = 0.05;

/** Tokens x catalog prices in USD; null when any input is missing. Never a guess. */
export function catalogCost(usage: ReplayUsage | null, prices: Prices): number | null {
  if (!usage || prices.inputPricePerMTok === null || prices.outputPricePerMTok === null)
    return null;
  return (
    (usage.promptTokens * prices.inputPricePerMTok +
      usage.completionTokens * prices.outputPricePerMTok) /
    1_000_000
  );
}

export function costsDisagree(gatewayUsd: number | null, catalogUsd: number | null): boolean {
  if (gatewayUsd === null || catalogUsd === null) return false;
  const scale = Math.max(Math.abs(gatewayUsd), Math.abs(catalogUsd));
  if (scale === 0) return false;
  return Math.abs(gatewayUsd - catalogUsd) / scale > COST_MISMATCH_TOLERANCE;
}
