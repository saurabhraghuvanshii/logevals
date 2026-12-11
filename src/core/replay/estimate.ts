import type { ReplayableRequest } from "@/core/ingest/types";
import { catalogCost, type Prices } from "./cost";
import { skipReason, type ReplayModel } from "./request";

export type EstimateCase = {
  request: ReplayableRequest;
  promptTokens: number;
  /** The incumbent's answer length stands in for the candidate's. */
  completionTokens: number;
};

export type RunEstimate = {
  /** Sum over priced models, USD. Unpriced models add nothing and are listed. */
  totalUsd: number;
  perModel: { modelId: string; calls: number; usd: number | null }[];
  unpricedModels: string[];
};

/** Pre-run cost estimate from catalog prices; skipped cases are not counted. */
export function estimateRunCost(
  cases: readonly EstimateCase[],
  models: readonly (ReplayModel & Prices)[],
): RunEstimate {
  const perModel = models.map((model) => {
    const runnable = cases.filter((c) => skipReason(c.request, model) === null);
    const usage = {
      promptTokens: runnable.reduce((s, c) => s + c.promptTokens, 0),
      completionTokens: runnable.reduce((s, c) => s + c.completionTokens, 0),
    };
    return { modelId: model.id, calls: runnable.length, usd: catalogCost(usage, model) };
  });
  return {
    totalUsd: perModel.reduce((s, m) => s + (m.usd ?? 0), 0),
    perModel,
    unpricedModels: perModel.filter((m) => m.usd === null).map((m) => m.modelId),
  };
}
