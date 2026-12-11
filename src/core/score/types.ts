import type { IncumbentOutput, ReplayableRequest, TaskKind } from "../ingest/types";

/** Candidate vs incumbent on one case. */
export const VERDICTS = ["better", "equal", "worse"] as const;
export type Verdict = (typeof VERDICTS)[number];

/** How a verdict was reached. Everything except `judge` costs no judge call. */
export const SCORE_METHODS = [
  "identical",
  "hard_check",
  "label_match",
  "exact_match",
  "unsupported",
  "judge",
] as const;
export type ScoreMethod = (typeof SCORE_METHODS)[number];

/** One deterministic check. `detail` names keys or schema rules, never log text. */
export type CheckResult = { name: string; passed: boolean; detail?: string };

export type ScoreInput = {
  taskKind: TaskKind;
  request: ReplayableRequest;
  /** The logged answer: the reference, not ground truth. */
  incumbent: IncumbentOutput;
  candidate: IncumbentOutput;
};

export type Decision = {
  checks: CheckResult[];
  /** Null when the hard checks pass but cannot decide alone: ask the judge. */
  verdict: Verdict | null;
  method: Exclude<ScoreMethod, "judge" | "unsupported"> | null;
};
