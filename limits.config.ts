import type { KeyLimits } from "@/core/recommend/capacity";

/**
 * Gateway key limits the capacity profile is compared against. RouterPlus does
 * not document the JSON shape of GET /v1/limits, so these are its documented
 * defaults instead of a live lookup. Edit them when your key has other limits.
 */
export const keyLimits: KeyLimits = {
  source:
    "RouterPlus default key limits (docs, /docs/admission, read 2026-12-12: 1M TPM, 8 concurrent; 300 RPM as read 2026-12-09). Until an org adds credit, keys are held to 20 RPM.",
  requestsPerMinute: 300,
  tokensPerMinute: 1_000_000,
  concurrentRequests: 8,
};
