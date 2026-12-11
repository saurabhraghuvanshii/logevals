import type { ReplayErrorKind } from "./types";

export type ReplayRow = {
  modelId: string;
  status: "ok" | "error" | "skipped";
  ttftMs: number | null;
  totalMs: number | null;
  costUsd: number | null;
  catalogCostUsd: number | null;
  costMismatch: boolean;
  retries: number;
  attempts: number | null;
  droppedParams: string[];
  errorKind: string | null;
  skipReason: string | null;
};

export type ModelSummary = {
  modelId: string;
  ok: number;
  error: number;
  skipped: number;
  errorsByKind: Partial<Record<ReplayErrorKind | string, number>>;
  skipsByReason: Record<string, number>;
  /** Sum of `usage.cost`; null if any ok replay had no gateway cost. */
  costUsd: number | null;
  /** Sum of catalog costs; null if any ok replay had no catalog cost. */
  catalogCostUsd: number | null;
  costMismatches: number;
  /** Replays the gateway changed (dropped params): not comparable. */
  notComparable: number;
  retries: number;
  /** Replays where the gateway failed over between providers (x-tm-attempts > 1). */
  failovers: number;
  ttftMs: { p50: number | null; p95: number | null };
  totalMs: { p50: number | null; p95: number | null };
};

/** Nearest-rank percentile of the non-null values; null when there are none. */
export function percentile(values: readonly (number | null)[], p: number): number | null {
  const sorted = values.filter((v): v is number => v !== null).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(Math.max(rank, 1), sorted.length) - 1] ?? null;
}

function sumOrNull(values: (number | null)[]): number | null {
  let total = 0;
  for (const v of values) {
    if (v === null) return null;
    total += v;
  }
  return total;
}

const bump = (counts: Record<string, number>, key: string | null) => {
  if (key !== null) counts[key] = (counts[key] ?? 0) + 1;
};

export function summarizeReplays(
  rows: readonly ReplayRow[],
  modelIds: readonly string[],
): ModelSummary[] {
  return modelIds.map((modelId) => {
    const mine = rows.filter((r) => r.modelId === modelId);
    const ok = mine.filter((r) => r.status === "ok");
    const errorsByKind: Record<string, number> = {};
    const skipsByReason: Record<string, number> = {};
    for (const r of mine) {
      if (r.status === "error") bump(errorsByKind, r.errorKind);
      if (r.status === "skipped") bump(skipsByReason, r.skipReason);
    }
    return {
      modelId,
      ok: ok.length,
      error: mine.filter((r) => r.status === "error").length,
      skipped: mine.filter((r) => r.status === "skipped").length,
      errorsByKind,
      skipsByReason,
      costUsd: sumOrNull(ok.map((r) => r.costUsd)),
      catalogCostUsd: sumOrNull(ok.map((r) => r.catalogCostUsd)),
      costMismatches: ok.filter((r) => r.costMismatch).length,
      notComparable: ok.filter((r) => r.droppedParams.length > 0).length,
      retries: mine.reduce((s, r) => s + r.retries, 0),
      failovers: ok.filter((r) => (r.attempts ?? 1) > 1).length,
      ttftMs: {
        p50: percentile(
          ok.map((r) => r.ttftMs),
          50,
        ),
        p95: percentile(
          ok.map((r) => r.ttftMs),
          95,
        ),
      },
      totalMs: {
        p50: percentile(
          ok.map((r) => r.totalMs),
          50,
        ),
        p95: percentile(
          ok.map((r) => r.totalMs),
          95,
        ),
      },
    };
  });
}
