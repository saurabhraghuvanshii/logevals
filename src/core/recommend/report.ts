/**
 * Builds the whole report from stored run data: per-cluster decisions, savings
 * with a range, latency, capacity, sensitivity to the bar, and limitations.
 * Pure: the caller loads the inputs, so changing the bar re-runs nothing.
 */
import type { TaskKind } from "../ingest/types";
import type { GroupStats } from "../score/stats";
import {
  capacityProfile,
  compareToLimits,
  peakConcurrency,
  type CapacityProfile,
  type KeyLimits,
  type LimitCheck,
} from "./capacity";
import {
  addRanges,
  latencyStats,
  meanCost,
  pairedSaving,
  projectVolume,
  scaleRange,
  type LatencyStats,
  type Range,
  type VolumeProjection,
} from "./money";
import { pickPerCluster, type CandidateEval, type ClusterDecision, type PickOptions } from "./pick";

export const SENSITIVITY_BARS = [0.85, 0.9, 0.92, 0.95];

export type ReportModel = {
  id: string;
  label: string;
  role: "incumbent" | "candidate";
  inputPricePerMTok: number | null;
  outputPricePerMTok: number | null;
};

export type ReportCluster = {
  id: string;
  label: string;
  taskKind: TaskKind;
  size: number;
  trafficShare: number;
};

export type ReportReplay = {
  clusterId: string;
  caseId: string;
  modelId: string;
  status: "ok" | "error" | "skipped";
  costUsd: number | null;
  ttftMs: number | null;
  totalMs: number | null;
  droppedParams: readonly string[];
};

export type ReportLog = {
  clusterId: string | null;
  ts: Date | null;
  promptTokens: number;
  completionTokens: number;
};

export type ReportInputs = {
  run: {
    id: string;
    profile: "real" | "mock" | "direct";
    qualityBar: number;
    pricesAsOf: string;
    rerunIncumbent: boolean;
  };
  models: readonly ReportModel[];
  clusters: readonly ReportCluster[];
  quality: readonly GroupStats[];
  replays: readonly ReportReplay[];
  /** All of the project's log records (for volume and capacity). */
  logs: readonly ReportLog[];
  /** Logged tokens of each eval case, for the incumbent cost when it was not re-run. */
  caseTokens: ReadonlyMap<string, { promptTokens: number; completionTokens: number }>;
  judge: { models: readonly string[]; calls: number; costUsd: number };
  limits: KeyLimits;
};

export type ReportOptions = PickOptions & { monthlyVolume?: number };

export type ClusterRow = {
  clusterId: string;
  label: string;
  taskKind: TaskKind;
  trafficShare: number;
  monthlyVolume: number | null;
  decision: ClusterDecision["decision"];
  incumbentModel: string;
  recommendedModel: string;
  /** Quality of the recommended candidate; null when keeping the incumbent. */
  quality: { rate: number | null; interval: [number, number] | null; scored: number } | null;
  costPerRequest: { incumbent: number | null; recommended: number | null };
  costChangePct: number | null;
  latency: { incumbent: LatencyStats; recommended: LatencyStats };
  monthlyCost: { current: number | null; projected: Range | null };
  savingsMonthly: Range | null;
  /** Why the incumbent stays, or what limits the saving. */
  notes: string[];
  closest: CandidateEval | null;
  candidates: CandidateEval[];
  capacity: CapacityProfile;
  peakConcurrency: number | null;
};

export type Report = {
  runId: string;
  profile: ReportInputs["run"]["profile"];
  settings: { qualityBar: number; strict: boolean };
  incumbent: ReportModel;
  volume: VolumeProjection;
  summary: {
    currentMonthlyUsd: number | null;
    projectedMonthlyUsd: Range | null;
    savingsMonthlyUsd: Range | null;
    savingsPct: number | null;
    /** Share of traffic whose cluster gets a cheaper model. */
    trafficShareMovable: number;
    /** Clusters left out of the money numbers, with why. */
    excluded: { clusterId: string; label: string; reason: string }[];
  };
  clusters: ClusterRow[];
  sensitivity: { bar: number; switched: number; savingsMonthlyUsd: Range | null }[];
  capacity: { total: CapacityProfile; peakConcurrency: number | null; limits: LimitCheck[] };
  limitations: string[];
};

export class ReportInputError extends Error {
  override readonly name = "ReportInputError";
}

type ClusterCore = {
  decision: ClusterDecision;
  incumbentCost: number | null;
  saving: Range | null;
  volume: number | null;
  current: number | null;
  exclusion: string | null;
};

const okRows = (rows: readonly ReportReplay[]) => rows.filter((r) => r.status === "ok");

/** Incumbent cost of one case: its re-run cost, else logged tokens x list price. */
function incumbentCaseCost(
  inputs: ReportInputs,
  incumbent: ReportModel,
  caseId: string,
  rerun: ReadonlyMap<string, ReportReplay>,
): number | null {
  const r = rerun.get(caseId);
  if (r && r.status === "ok") return r.costUsd;
  const t = inputs.caseTokens.get(caseId);
  const { inputPricePerMTok: inP, outputPricePerMTok: outP } = incumbent;
  if (!t || inP === null || outP === null) return null;
  return (t.promptTokens * inP + t.completionTokens * outP) / 1_000_000;
}

/** Decision and money for one cluster at one setting. */
function clusterCore(
  inputs: ReportInputs,
  incumbent: ReportModel,
  cluster: ReportCluster,
  volume: VolumeProjection,
  opts: ReportOptions,
): ClusterCore {
  const rows = inputs.replays.filter((r) => r.clusterId === cluster.id);
  const rerun = new Map(
    rows.filter((r) => r.modelId === incumbent.id).map((r) => [r.caseId, r] as const),
  );
  const caseIds = [...new Set(rows.map((r) => r.caseId))];
  const incCosts = caseIds.map((id) => incumbentCaseCost(inputs, incumbent, id, rerun));
  const incumbentCost = meanCost(incCosts);
  const candidates = inputs.models
    .filter((m) => m.role === "candidate")
    .map((m) => {
      const mine = rows.filter((r) => r.modelId === m.id);
      return {
        modelId: m.id,
        quality:
          inputs.quality.find((q) => q.clusterId === cluster.id && q.modelId === m.id) ?? null,
        costPerRequest: meanCost(okRows(mine).map((r) => r.costUsd)),
        p95TotalMs: latencyStats(okRows(mine)).totalMs.p95,
      };
    });
  const decision = pickPerCluster(candidates, incumbentCost, opts);
  const vol = volume.source === "unavailable" ? null : (volume.perCluster.get(cluster.id) ?? 0);
  const current = vol !== null && incumbentCost !== null ? vol * incumbentCost : null;
  let saving: Range | null = null;
  let exclusion: string | null = null;
  if (incumbentCost === null) exclusion = "incumbent price unknown";
  else if (vol === null) exclusion = "monthly volume unknown";
  else if (decision.chosen) {
    const chosenId = decision.chosen.modelId;
    const pairs = caseIds.flatMap((id, i) => {
      const cand = rows.find((r) => r.caseId === id && r.modelId === chosenId);
      const inc = incCosts[i];
      return cand?.status === "ok" && cand.costUsd !== null && inc !== null && inc !== undefined
        ? [{ incumbent: inc, candidate: cand.costUsd }]
        : [];
    });
    const perRequest = pairedSaving(pairs, { seed: `${inputs.run.id}|${cluster.id}|${chosenId}` });
    saving = perRequest ? scaleRange(perRequest, vol) : null;
  }
  return { decision, incumbentCost, saving, volume: vol, current, exclusion };
}

/** Savings totals over clusters; the projected range is current minus the saving range. */
export function computeSavings(cores: readonly ClusterCore[]) {
  const counted = cores.filter((c) => c.exclusion === null && c.current !== null);
  const current = counted.length > 0 ? counted.reduce((s, c) => s + (c.current ?? 0), 0) : null;
  const savings =
    counted.length > 0 ? addRanges(counted.flatMap((c) => (c.saving ? [c.saving] : []))) : null;
  const projected =
    current !== null && savings
      ? { mid: current - savings.mid, low: current - savings.high, high: current - savings.low }
      : null;
  return {
    currentMonthlyUsd: current,
    savingsMonthlyUsd: savings,
    projectedMonthlyUsd: projected,
    savingsPct: current && savings ? savings.mid / current : null,
  };
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

function limitations(inputs: ReportInputs, incumbent: ReportModel, rows: ClusterRow[]): string[] {
  const out = [
    `The incumbent's logged answer is the reference, not ground truth: a candidate that is right where the incumbent was wrong can be scored "worse".`,
  ];
  const scored = inputs.quality.map((q) => q.scored);
  if (scored.length > 0) {
    out.push(
      `Sample sizes: ${Math.min(...scored) === Math.max(...scored) ? Math.min(...scored) : `${Math.min(...scored)} to ${Math.max(...scored)}`} scored cases per cluster and model; fewer than 20 is reported as insufficient data and never recommended.`,
    );
  }
  const judges = inputs.judge.models.length > 0 ? inputs.judge.models.join(", ") : "none";
  out.push(
    `Judge model: ${judges} (${inputs.judge.calls} calls, $${inputs.judge.costUsd.toFixed(2)}). Each case was judged twice with the answers swapped.`,
  );
  if (inputs.judge.models.includes(incumbent.id)) {
    out.push(
      `The judge is the incumbent model, which may favour the incumbent's style; this errs towards keeping the incumbent.`,
    );
  }
  out.push(
    `Prices as of ${inputs.run.pricesAsOf.slice(0, 10)}; costs are list price times measured tokens.`,
  );
  if (inputs.run.profile === "mock") {
    out.push("Mock run: synthetic models and made-up prices. Not a real result.");
  }
  if (inputs.run.profile === "direct") {
    out.push(
      "Run on the Claude API directly: cost is list price times usage (thinking tokens included), not a gateway-reported cost.",
    );
  }
  const ok = okRows(inputs.replays);
  const changed = ok.filter((r) => r.droppedParams.length > 0);
  if (changed.length > 0) {
    const params = [...new Set(changed.flatMap((r) => r.droppedParams))].sort().join(", ");
    out.push(
      `${pct(changed.length / ok.length)} of replays had request fields removed because the model does not accept them (${params}).`,
    );
  }
  if (rows.some((r) => r.monthlyVolume === null)) {
    out.push("Monthly volume is unknown for some clusters; they are left out of the savings.");
  }
  return out;
}

export function buildReport(inputs: ReportInputs, opts: ReportOptions): Report {
  const incumbent = inputs.models.find((m) => m.role === "incumbent");
  if (!incumbent) throw new ReportInputError("The run has no incumbent model");
  const strict = opts.strict ?? true;
  const volume = projectVolume(
    inputs.logs,
    opts.monthlyVolume === undefined ? {} : { monthlyVolume: opts.monthlyVolume },
  );
  const cores = inputs.clusters.map((c) => clusterCore(inputs, incumbent, c, volume, opts));
  const total = capacityProfile(inputs.logs);

  const rows: ClusterRow[] = inputs.clusters.map((cluster, i) => {
    const core = cores[i] as ClusterCore;
    const { decision } = core;
    const recommended = decision.chosen?.modelId ?? incumbent.id;
    const clusterRows = inputs.replays.filter((r) => r.clusterId === cluster.id);
    const lat = (id: string) => latencyStats(okRows(clusterRows.filter((r) => r.modelId === id)));
    const recCost = decision.chosen ? decision.chosen.costPerRequest : core.incumbentCost;
    const capacity = capacityProfile(inputs.logs.filter((l) => l.clusterId === cluster.id));
    const notes = decision.chosen ? [] : [...(decision.closest?.reasons ?? ["no candidates"])];
    if (core.exclusion) notes.push(`left out of savings: ${core.exclusion}`);
    return {
      clusterId: cluster.id,
      label: cluster.label,
      taskKind: cluster.taskKind,
      trafficShare: cluster.trafficShare,
      monthlyVolume: core.volume,
      decision: decision.decision,
      incumbentModel: incumbent.id,
      recommendedModel: recommended,
      quality: decision.chosen
        ? {
            rate: decision.chosen.rate,
            interval: decision.chosen.interval,
            scored: decision.chosen.scored,
          }
        : null,
      costPerRequest: { incumbent: core.incumbentCost, recommended: recCost },
      costChangePct:
        core.incumbentCost && recCost !== null ? recCost / core.incumbentCost - 1 : null,
      latency: { incumbent: lat(incumbent.id), recommended: lat(recommended) },
      monthlyCost: {
        current: core.current,
        projected:
          core.current !== null
            ? core.saving
              ? {
                  mid: core.current - core.saving.mid,
                  low: core.current - core.saving.high,
                  high: core.current - core.saving.low,
                }
              : { mid: core.current, low: core.current, high: core.current }
            : null,
      },
      savingsMonthly: core.saving,
      notes,
      closest: decision.closest,
      candidates: decision.candidates,
      capacity,
      peakConcurrency: capacity.available
        ? peakConcurrency(capacity.peakRpm, lat(recommended).totalMs.p95)
        : null,
    };
  });

  const money = computeSavings(cores);
  const movable = rows
    .filter((r) => r.decision === "switch")
    .reduce((s, r) => s + r.trafficShare, 0);
  const slowestP95 = Math.max(...rows.map((r) => r.latency.recommended.totalMs.p95 ?? 0), 0);
  const totalConcurrency = total.available
    ? peakConcurrency(total.peakRpm, slowestP95 || null)
    : null;

  return {
    runId: inputs.run.id,
    profile: inputs.run.profile,
    settings: { qualityBar: opts.bar, strict },
    incumbent,
    volume,
    summary: {
      ...money,
      trafficShareMovable: movable,
      excluded: rows.flatMap((r, i) =>
        cores[i]?.exclusion
          ? [{ clusterId: r.clusterId, label: r.label, reason: cores[i].exclusion }]
          : [],
      ),
    },
    clusters: rows,
    sensitivity: SENSITIVITY_BARS.map((bar) => {
      const at = inputs.clusters.map((c) =>
        clusterCore(inputs, incumbent, c, volume, { ...opts, bar }),
      );
      return {
        bar,
        switched: at.filter((c) => c.decision.decision === "switch").length,
        savingsMonthlyUsd: computeSavings(at).savingsMonthlyUsd,
      };
    }),
    capacity: {
      total,
      peakConcurrency: totalConcurrency,
      limits: compareToLimits(
        {
          peakRpm: total.available ? total.peakRpm : null,
          peakTpm: total.available ? total.peakTpm : null,
          peakConcurrency: totalConcurrency,
        },
        inputs.limits,
      ),
    },
    limitations: limitations(inputs, incumbent, rows),
  };
}
