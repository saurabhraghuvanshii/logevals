/**
 * How each mock model behaves. Quality is the share of synthetic cases a model
 * answers correctly per task; the rest get a deterministic, plausible wrong answer.
 * Made-up numbers chosen so a mock report shows a mix of passes and fails.
 */
import type { SyntheticTask } from "./synthetic";

export type MockModelBehaviour = {
  quality: Record<SyntheticTask, number>;
  supportsTools: boolean;
  supportsJsonMode: boolean;
  /** Time to first token, ms, before latency scaling. */
  ttftMs: number;
  /** Per output token, ms, before latency scaling. */
  msPerToken: number;
};

const all = (q: number): Record<SyntheticTask, number> => ({
  triage: q,
  invoice: q,
  orders: q,
  cooking: q,
});

export const MOCK_BEHAVIOUR: Record<string, MockModelBehaviour> = {
  "mock/frontier-large": {
    quality: all(0.99),
    supportsTools: true,
    supportsJsonMode: true,
    ttftMs: 700,
    msPerToken: 14,
  },
  "mock/balanced-medium": {
    quality: { triage: 0.97, invoice: 0.96, orders: 0.93, cooking: 0.97 },
    supportsTools: true,
    supportsJsonMode: true,
    ttftMs: 380,
    msPerToken: 8,
  },
  "mock/fast-small": {
    quality: { triage: 0.97, invoice: 0.8, orders: 0.7, cooking: 0.9 },
    supportsTools: true,
    supportsJsonMode: true,
    ttftMs: 200,
    msPerToken: 4,
  },
  "mock/tiny-notools": {
    quality: { triage: 0.95, invoice: 0.6, orders: 0, cooking: 0.75 },
    supportsTools: false,
    supportsJsonMode: true,
    ttftMs: 120,
    msPerToken: 2,
  },
  "mock/unpriced-beta": {
    quality: all(0.95),
    supportsTools: true,
    supportsJsonMode: true,
    ttftMs: 450,
    msPerToken: 9,
  },
  "mock/labeler": {
    quality: all(1),
    supportsTools: false,
    supportsJsonMode: true,
    ttftMs: 150,
    msPerToken: 2,
  },
  "mock/judge": {
    quality: all(1),
    supportsTools: false,
    supportsJsonMode: true,
    ttftMs: 300,
    msPerToken: 3,
  },
};
