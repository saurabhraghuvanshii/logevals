import type { ClaudeApiRules } from "@/core/anthropic/request";
import type { ModelConfig } from "@/core/models/resolve";

/**
 * Models called directly on the Claude API (MODEL_PROFILE=direct, ANTHROPIC_API_KEY).
 * Prices come from catalogs/anthropic.json (Anthropic's list prices). RouterPlus
 * stays available as MODEL_PROFILE=real.
 *
 * Every model here, plus JUDGE_MODEL and LABELER_MODEL, needs an entry in
 * `directModelRules`. JUDGE_MODEL must not be a candidate.
 *
 * `supportsJsonMode` is true for all: Claude has no `json_object` mode, so that
 * field is dropped (and the replay flagged) while the prompt still asks for JSON.
 */
export const directModels: ModelConfig[] = [
  {
    id: "claude-fable-5-1",
    label: "Claude Fable 5.1",
    role: "incumbent",
    supportsTools: true,
    supportsJsonMode: true,
  },
  ...(
    [
      ["claude-fable-5", "Claude Fable 5"],
      ["claude-opus-5-5", "Claude Opus 5.5"],
      ["claude-opus-5", "Claude Opus 5"],
      ["claude-opus-4-8", "Claude Opus 4.8"],
      ["claude-opus-4-7", "Claude Opus 4.7"],
      ["claude-opus-4-6", "Claude Opus 4.6"],
      ["claude-sonnet-5", "Claude Sonnet 5"],
    ] as const
  ).map(([id, label]) => ({
    id,
    label,
    role: "candidate" as const,
    supportsTools: true,
    supportsJsonMode: true,
  })),
];

/**
 * What each model accepts, from Anthropic's model docs (checked 2026-12-12):
 * every model here rejects `temperature`; Fable 5.1 and Opus 5.5 reject forced
 * `tool_choice`; JSON Schema outputs exist on Opus 4.8 and later, Sonnet 5, Fable.
 */
export const directModelRules: Record<string, ClaudeApiRules> = {
  "claude-fable-5-1": { sampling: false, forcedToolChoice: false, structuredOutputs: true },
  "claude-fable-5": { sampling: false, forcedToolChoice: true, structuredOutputs: true },
  "claude-opus-5-5": { sampling: false, forcedToolChoice: false, structuredOutputs: true },
  "claude-opus-5": { sampling: false, forcedToolChoice: true, structuredOutputs: true },
  "claude-opus-4-8": { sampling: false, forcedToolChoice: true, structuredOutputs: true },
  "claude-opus-4-7": { sampling: false, forcedToolChoice: true, structuredOutputs: false },
  // The docs allowed temperature here; the API rejected it on 2026-12-12 ("Extra inputs are not permitted").
  "claude-opus-4-6": { sampling: false, forcedToolChoice: true, structuredOutputs: false },
  "claude-sonnet-5": { sampling: false, forcedToolChoice: true, structuredOutputs: true },
};
