import type { ModelConfig } from "@/core/models/resolve";

/**
 * Synthetic models served by the local mock gateway (`pnpm mock:gateway`).
 * Used when MODEL_PROFILE=mock. Prices come from fixtures/mock-catalog.json and
 * are made up; reports from this profile are labelled as mock.
 */
export const mockModels: ModelConfig[] = [
  {
    id: "mock/frontier-large",
    label: "Frontier Large (mock)",
    role: "incumbent",
    supportsTools: true,
    supportsJsonMode: true,
  },
  {
    id: "mock/balanced-medium",
    label: "Balanced Medium (mock)",
    role: "candidate",
    supportsTools: true,
    supportsJsonMode: true,
  },
  {
    id: "mock/fast-small",
    label: "Fast Small (mock)",
    role: "candidate",
    supportsTools: true,
    supportsJsonMode: true,
  },
  {
    id: "mock/tiny-notools",
    label: "Tiny, no tools (mock)",
    role: "candidate",
    supportsTools: false,
    supportsJsonMode: true,
  },
  {
    id: "mock/unpriced-beta",
    label: "Unpriced Beta (mock)",
    role: "candidate",
    supportsTools: true,
    supportsJsonMode: true,
  },
];
