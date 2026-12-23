/** Number formatting shared by the pages. Unknown values render as a dash or "unknown". */
import type { Range } from "@/core/recommend/money";

export const usd = (x: number | null | undefined) => {
  if (x === null || x === undefined) return "unknown";
  const digits = Math.abs(x) < 10 ? 2 : 0;
  return `$${x.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
};

/** Cost per 1,000 requests from a cost per request. */
export const usdPer1k = (perRequest: number | null) =>
  perRequest === null ? "price unknown" : `$${(perRequest * 1000).toFixed(2)}`;

export const pct = (x: number | null | undefined, digits = 0) =>
  x === null || x === undefined ? "—" : `${(x * 100).toFixed(digits)}%`;

export const signedPct = (x: number | null) =>
  x === null ? "—" : `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x * 100).toFixed(0)}%`;

export const ms = (x: number | null | undefined) =>
  x === null || x === undefined ? "—" : `${Math.round(x).toLocaleString("en-US")} ms`;

export const int = (x: number | null | undefined) =>
  x === null || x === undefined ? "—" : Math.round(x).toLocaleString("en-US");

export const usdRange = (r: Range | null) =>
  r === null ? "unknown" : `${usd(r.mid)} (${usd(r.low)} to ${usd(r.high)})`;

export const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

export const dateTime = (d: Date | null | undefined) =>
  d ? d.toISOString().slice(0, 16).replace("T", " ") + " UTC" : "—";

/** How a score was decided, in words. */
export const METHOD_LABEL: Record<string, string> = {
  identical: "identical answer",
  hard_check: "failed a hard check",
  label_match: "label compared",
  exact_match: "exact match",
  judge: "judge",
  unsupported: "could not run",
};
