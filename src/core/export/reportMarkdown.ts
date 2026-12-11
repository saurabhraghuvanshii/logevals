/** The report as a Markdown file: summary, per-cluster table, capacity, method, limitations. */
import { weekdayName } from "../recommend/capacity";
import type { Range } from "../recommend/money";
import type { Report } from "../recommend/report";

const usd = (x: number | null) =>
  x === null
    ? "unknown"
    : `$${x.toLocaleString("en-US", { maximumFractionDigits: x < 10 ? 2 : 0, minimumFractionDigits: x < 10 ? 2 : 0 })}`;
const perK = (x: number | null) => (x === null ? "price unknown" : `$${(x * 1000).toFixed(2)}`);
const pct = (x: number | null, digits = 0) =>
  x === null ? "n/a" : `${(x * 100).toFixed(digits)}%`;
const range = (r: Range | null) =>
  r === null ? "unknown" : `${usd(r.mid)} (range ${usd(r.low)} to ${usd(r.high)})`;
const ms = (x: number | null) =>
  x === null ? "n/a" : `${Math.round(x).toLocaleString("en-US")} ms`;

export function reportToMarkdown(report: Report): string {
  const s = report.summary;
  const lines: string[] = [];
  const title =
    report.profile === "mock"
      ? "Model routing report (MOCK RUN, synthetic data)"
      : "Model routing report";
  lines.push(`# ${title}`, "");
  lines.push(
    `Run \`${report.runId}\` · incumbent **${report.incumbent.label}** · quality bar ${pct(report.settings.qualityBar)}${report.settings.strict ? " (strict)" : ""}`,
    "",
  );

  lines.push("## Summary", "");
  const vol = report.volume;
  lines.push(
    vol.source === "log_window"
      ? `- Volume: ${Math.round(vol.total).toLocaleString("en-US")} requests/month, scaled from a ${vol.windowDays.toFixed(1)}-day log window.`
      : vol.source === "user"
        ? `- Volume: ${Math.round(vol.total).toLocaleString("en-US")} requests/month (given).`
        : `- Volume: ${vol.reason}`,
  );
  lines.push(`- Current spend: ${usd(s.currentMonthlyUsd)}/month`);
  lines.push(`- Projected spend: ${range(s.projectedMonthlyUsd)}/month`);
  lines.push(`- Savings: ${range(s.savingsMonthlyUsd)}/month (${pct(s.savingsPct)})`);
  lines.push(`- Traffic that can move to a cheaper model: ${pct(s.trafficShareMovable)}`);
  for (const e of s.excluded) lines.push(`- Not counted: ${e.label} (${e.reason})`);
  lines.push("");

  lines.push("## Per task", "");
  lines.push(
    "| Task | Traffic | Recommended model | Quality (95% interval) | Cost / 1k requests | Change | p95 latency | Savings / month |",
    "|---|---|---|---|---|---|---|---|",
  );
  for (const c of report.clusters) {
    const q = c.quality
      ? `${pct(c.quality.rate, 1)} (${pct(c.quality.interval?.[0] ?? null)}–${pct(c.quality.interval?.[1] ?? null)}, n=${c.quality.scored})`
      : "keep incumbent";
    lines.push(
      `| ${c.label} | ${pct(c.trafficShare)} | ${c.recommendedModel} | ${q} | ${perK(c.costPerRequest.incumbent)} → ${perK(c.costPerRequest.recommended)} | ${c.costChangePct === null ? "n/a" : pct(c.costChangePct)} | ${ms(c.latency.incumbent.totalMs.p95)} → ${ms(c.latency.recommended.totalMs.p95)} | ${c.decision === "switch" ? range(c.savingsMonthly) : "—"} |`,
    );
  }
  lines.push("");
  const kept = report.clusters.filter((c) => c.decision === "keep");
  if (kept.length > 0) {
    lines.push("### Why the incumbent stays", "");
    for (const c of kept) {
      const closest = c.closest
        ? `closest: ${c.closest.modelId} at ${pct(c.closest.rate, 1)}`
        : "no candidate";
      lines.push(
        `- **${c.label}** (${closest}): ${c.notes.join("; ") || "no cheaper candidate passed"}.`,
      );
    }
    lines.push("");
  }

  lines.push("## Sensitivity to the quality bar", "");
  lines.push("| Bar | Tasks switched | Savings / month |", "|---|---|---|");
  for (const row of report.sensitivity) {
    lines.push(
      `| ${pct(row.bar)} | ${row.switched} of ${report.clusters.length} | ${range(row.savingsMonthlyUsd)} |`,
    );
  }
  lines.push("");

  lines.push("## Capacity", "");
  const cap = report.capacity.total;
  if (!cap.available) {
    lines.push(`Capacity profile ${cap.reason}.`);
  } else {
    lines.push(
      `- Average ${cap.avgRpm.toFixed(2)} requests/min, peak ${cap.peakRpm} request${cap.peakRpm === 1 ? "" : "s"}/min (${cap.peakToAverage.toFixed(1)}x average) at ${cap.peakMinute}.`,
      `- Average ${Math.round(cap.avgTpm).toLocaleString("en-US")} tokens/min, peak ${cap.peakTpm.toLocaleString("en-US")} tokens/min.`,
      `- Busiest hour ${cap.busiestHourUtc}:00 UTC; busiest day ${weekdayName(cap.busiestWeekdayUtc)}.`,
      `- Estimated peak concurrency: ${report.capacity.peakConcurrency ?? "n/a"} requests in flight.`,
    );
    for (const l of report.capacity.limits) lines.push(`- ${l.sentence}`);
  }
  lines.push("");

  lines.push("## Method", "");
  lines.push(
    "Logs were clustered into tasks; each task's eval set was replayed on every candidate with only the model changed. Deterministic checks ran first (JSON, schema, tool name and arguments, labels, refusals, length); the rest were judged pairwise against the incumbent's logged answer, twice with the answers swapped. A candidate is recommended for a task when its non-inferiority rate (better + equal) clears the bar with at least 20 scored cases, hard checks fail on under 2% of cases, in strict mode the interval's lower bound clears the bar minus 5 points, and it is cheaper than the incumbent. Savings are the mean per-request cost difference on the same cases, times monthly volume, with a 90% bootstrap range.",
    "",
  );
  lines.push("## Limitations", "");
  for (const l of report.limitations) lines.push(`- ${l}`);
  lines.push("");
  return lines.join("\n");
}
