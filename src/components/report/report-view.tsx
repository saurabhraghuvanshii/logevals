import type { ReactNode } from "react";
import { PassFail } from "@/components/app/status";
import { Section, Stat } from "@/components/app/page";
import { weekdayName } from "@/core/recommend/capacity";
import { SENSITIVITY_BARS, type Report } from "@/core/recommend/report";
import { int, pct, usd, usdRange } from "@/lib/format";
import { CostChart, LatencyChart, QualityChart } from "./report-charts";
import { ReportTable } from "./report-table";

const PROFILE_BANNER = {
  mock: "Mock run: synthetic models and made-up prices from the local mock gateway. Not a real recommendation.",
  direct: "Direct run on the Claude API. Costs are list prices times tokens, not gateway charges.",
  real: null,
};

export const METHOD =
  "Logs were grouped into tasks and a stratified eval set was sampled from each. Every case was replayed on each candidate with only the model changed. Deterministic checks ran first (JSON and schema, tool name and arguments, labels, refusals); the rest were judged pairwise against the current model's logged answer, twice with the order swapped. A candidate is recommended for a task when it is cheaper, at least as good on the bar's share of cases with 20 or more cases scored, fails hard checks on under 2% of cases, and (strict mode) its interval's low end clears the bar minus 5 points. Savings are the mean per-request cost difference on the same cases times monthly volume, with a 90% bootstrap range.";

/**
 * The whole report, shared by the app page and the read-only share page. It
 * reads only the `Report` (aggregates and task names), never log content.
 */
export function ReportView({
  report,
  controls,
  exports,
  caseHref,
}: {
  report: Report;
  controls?: ReactNode;
  exports?: ReactNode;
  caseHref?: (clusterId: string, modelId: string) => string;
}) {
  const s = report.summary;
  const switched = report.clusters.filter((c) => c.decision === "switch").length;
  const banner = PROFILE_BANNER[report.profile];
  const vol = report.volume;
  const cap = report.capacity.total;
  const costData = report.clusters.map((c) => ({
    label: c.label,
    current: c.costPerRequest.incumbent === null ? null : c.costPerRequest.incumbent * 1000,
    recommended:
      c.decision === "switch" && c.costPerRequest.recommended !== null
        ? c.costPerRequest.recommended * 1000
        : null,
  }));
  const qualityData = report.clusters.flatMap((c) => {
    const e = c.decision === "switch" ? c.quality : c.closest;
    const model = c.decision === "switch" ? c.recommendedModel : c.closest?.modelId;
    if (!e || e.rate === null || !model) return [];
    const [lo, hi] = e.interval ?? [e.rate, e.rate];
    return [
      {
        label: c.label,
        model,
        rate: e.rate,
        error: [Math.max(0, e.rate - lo), Math.max(0, hi - e.rate)] as [number, number],
        switched: c.decision === "switch",
      },
    ];
  });
  const latencyData = report.clusters.map((c) => ({
    label: c.label,
    currentP50: c.latency.incumbent.totalMs.p50,
    currentP95: c.latency.incumbent.totalMs.p95,
    recommendedP50: c.decision === "switch" ? c.latency.recommended.totalMs.p50 : null,
    recommendedP95: c.decision === "switch" ? c.latency.recommended.totalMs.p95 : null,
  }));

  return (
    <div className="space-y-8">
      {banner ? (
        <p role="note" className="rounded-lg border border-dashed px-3 py-2 text-sm">
          <strong>{report.profile === "mock" ? "MOCK RUN. " : ""}</strong>
          {banner}
        </p>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4 print:grid-cols-4">
        <Stat
          label="Savings per month"
          value={s.savingsMonthlyUsd ? usd(s.savingsMonthlyUsd.mid) : "unknown"}
          hint={
            s.savingsMonthlyUsd
              ? `${pct(s.savingsPct)} of spend · range ${usd(s.savingsMonthlyUsd.low)} to ${usd(s.savingsMonthlyUsd.high)}`
              : "Needs monthly volume and prices"
          }
        />
        <Stat
          label="Spend per month"
          value={usd(s.currentMonthlyUsd)}
          hint={
            s.projectedMonthlyUsd
              ? `→ ${usd(s.projectedMonthlyUsd.mid)} with this routing`
              : undefined
          }
        />
        <Stat
          label="Tasks moved to a cheaper model"
          value={`${switched} of ${report.clusters.length}`}
          hint={`${pct(s.trafficShareMovable)} of traffic`}
        />
        <Stat
          label="Current model"
          value={<span className="text-base">{report.incumbent.label}</span>}
          hint={`Quality bar ${pct(report.settings.qualityBar)}${report.settings.strict ? ", strict" : ""}`}
        />
      </div>
      <p className="text-sm text-muted-foreground">
        {vol.source === "log_window"
          ? `Volume: ${int(vol.total)} requests/month, scaled from a ${vol.windowDays.toFixed(1)}-day log window.`
          : vol.source === "user"
            ? `Volume: ${int(vol.total)} requests/month (entered).`
            : `Volume: ${vol.reason}.`}
        {s.excluded.map((e) => ` Not counted: ${e.label} (${e.reason}).`).join("")}
      </p>

      {controls}

      <Section title="Per task">
        <ReportTable clusters={report.clusters} {...(caseHref ? { caseHref } : {})} />
      </Section>

      {/* One column on paper: charts keep their on-screen width and would clip in two. */}
      <div className="grid gap-6 lg:grid-cols-2 print:grid-cols-1">
        <Section title="Quality vs the bar" className="print-avoid-break">
          {qualityData.length > 0 ? (
            <QualityChart data={qualityData} bar={report.settings.qualityBar} />
          ) : (
            <p className="text-sm text-muted-foreground">No scored candidates yet.</p>
          )}
        </Section>
        <Section title="Cost per 1,000 requests" className="print-avoid-break">
          <CostChart data={costData} />
        </Section>
        <Section title="Latency" className="print:hidden">
          <LatencyChart data={latencyData} />
        </Section>
        <Section title="Sensitivity to the bar" className="print-avoid-break">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-muted-foreground">
                <th scope="col" className="py-1 font-medium">
                  Bar
                </th>
                <th scope="col" className="py-1 font-medium">
                  Tasks switched
                </th>
                <th scope="col" className="py-1 text-right font-medium">
                  Savings / month
                </th>
              </tr>
            </thead>
            <tbody>
              {report.sensitivity.map((row) => (
                <tr
                  key={row.bar}
                  className="border-b last:border-0"
                  aria-current={
                    Math.abs(row.bar - report.settings.qualityBar) < 1e-9 ? "true" : undefined
                  }
                >
                  <td className="py-1 tabular-nums">
                    {pct(row.bar)}
                    {Math.abs(row.bar - report.settings.qualityBar) < 1e-9 ? " (current)" : ""}
                  </td>
                  <td className="py-1 tabular-nums">
                    {row.switched} of {report.clusters.length}
                  </td>
                  <td className="py-1 text-right tabular-nums">
                    {usdRange(row.savingsMonthlyUsd)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      </div>

      <Section
        title="Capacity"
        description={`Limits from ${report.capacity.limits.length > 0 ? "limits.config.ts" : "—"}`}
        className="print-avoid-break"
      >
        {!cap.available ? (
          <p className="text-sm text-muted-foreground">Capacity profile {cap.reason}.</p>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            <ul className="space-y-1 text-sm">
              <li>
                Requests/min: average {cap.avgRpm.toFixed(2)}, peak {int(cap.peakRpm)} (
                {cap.peakToAverage.toFixed(1)}× average)
              </li>
              <li>
                Tokens/min: average {int(cap.avgTpm)}, peak {int(cap.peakTpm)}
              </li>
              <li>
                Busiest hour {cap.busiestHourUtc}:00 UTC, busiest day{" "}
                {weekdayName(cap.busiestWeekdayUtc)}
              </li>
              <li>
                Estimated peak concurrency: {report.capacity.peakConcurrency ?? "—"} in flight
              </li>
            </ul>
            <ul className="space-y-3">
              {report.capacity.limits.map((l) => {
                const used = l.needed !== null && l.allowed ? l.needed / l.allowed : null;
                return (
                  <li key={l.limit} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-sm">
                      <span>Peak {l.limit}</span>
                      {l.exceeded === null ? (
                        <span className="text-muted-foreground">unknown</span>
                      ) : (
                        <PassFail
                          passed={!l.exceeded}
                          label={l.exceeded ? "Over the limit" : "Within the limit"}
                        />
                      )}
                    </div>
                    {used !== null ? (
                      <div
                        role="meter"
                        aria-label={`Peak ${l.limit} as a share of the limit`}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={Math.round(used * 100)}
                        className="h-2 overflow-hidden rounded-full bg-muted"
                      >
                        <div
                          className={l.exceeded ? "h-full bg-fail" : "h-full bg-pass"}
                          style={{ width: `${Math.min(100, used * 100)}%` }}
                        />
                      </div>
                    ) : null}
                    <p className="text-xs text-muted-foreground">{l.sentence}</p>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </Section>

      {exports}

      <Section title="Method" className="print-avoid-break">
        <p className="text-sm text-muted-foreground">{METHOD}</p>
      </Section>
      <Section title="Limitations" className="print-avoid-break">
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          {report.limitations.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      </Section>
    </div>
  );
}

export { SENSITIVITY_BARS };
