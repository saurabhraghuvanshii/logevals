import Link from "next/link";
import type { ClusterRow } from "@/core/recommend/report";
import { ms, pct, signedPct, usd, usdPer1k } from "@/lib/format";
import { PassFail } from "@/components/app/status";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

/**
 * One row per task: the decision (with a word and a symbol, not just colour),
 * the model, its quality with interval, cost and latency before and after, and
 * the monthly saving. `caseHref` links each row to its scored cases; the share
 * page leaves it out.
 */
export function ReportTable({
  clusters,
  caseHref,
}: {
  clusters: readonly ClusterRow[];
  caseHref?: (clusterId: string, modelId: string) => string;
}) {
  return (
    <div className="overflow-x-auto">
      <Table>
        <caption className="sr-only">Recommendation per task</caption>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">Task</TableHead>
            <TableHead scope="col" className="text-right">
              Traffic
            </TableHead>
            <TableHead scope="col">Decision</TableHead>
            <TableHead scope="col">Model</TableHead>
            <TableHead scope="col" className="text-right">
              Quality (95% interval)
            </TableHead>
            <TableHead scope="col" className="text-right">
              Cost / 1k
            </TableHead>
            <TableHead scope="col" className="text-right">
              p95 latency
            </TableHead>
            <TableHead scope="col" className="text-right">
              Savings / month
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {clusters.map((c) => {
            const switched = c.decision === "switch";
            const evidence = switched ? c.quality : c.closest;
            const evidenceModel = switched ? c.recommendedModel : c.closest?.modelId;
            return [
              <TableRow key={c.clusterId} className="align-top" data-decision={c.decision}>
                <TableCell className="min-w-36 whitespace-normal">
                  <span className="font-medium">{c.label}</span>
                  {caseHref && evidenceModel ? (
                    <Link
                      href={caseHref(c.clusterId, evidenceModel)}
                      className="mt-1 block text-xs underline print:hidden"
                    >
                      Review cases
                    </Link>
                  ) : null}
                </TableCell>
                <TableCell className="text-right tabular-nums">{pct(c.trafficShare)}</TableCell>
                <TableCell>
                  <PassFail passed={switched} label={switched ? "Switch" : "Keep current"} />
                </TableCell>
                <TableCell className="font-mono text-xs">{c.recommendedModel}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {evidence ? (
                    <>
                      {pct(evidence.rate, 1)}
                      <span className="block text-xs text-muted-foreground">
                        {evidence.interval
                          ? `${pct(evidence.interval[0])}–${pct(evidence.interval[1])}`
                          : "no interval"}
                        , n={evidence.scored}
                        {switched ? "" : " (closest)"}
                      </span>
                    </>
                  ) : (
                    "—"
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {switched ? (
                    <>
                      {usdPer1k(c.costPerRequest.incumbent)} →{" "}
                      {usdPer1k(c.costPerRequest.recommended)}
                      <span className="block text-xs text-muted-foreground">
                        {signedPct(c.costChangePct)}
                      </span>
                    </>
                  ) : (
                    usdPer1k(c.costPerRequest.incumbent)
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {switched ? (
                    <>
                      {ms(c.latency.recommended.totalMs.p95)}
                      <span className="block text-xs text-muted-foreground">
                        was {ms(c.latency.incumbent.totalMs.p95)}
                      </span>
                    </>
                  ) : (
                    ms(c.latency.incumbent.totalMs.p95)
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {switched && c.savingsMonthly ? (
                    <>
                      {usd(c.savingsMonthly.mid)}
                      <span className="block text-xs text-muted-foreground">
                        {usd(c.savingsMonthly.low)} to {usd(c.savingsMonthly.high)}
                      </span>
                    </>
                  ) : switched ? (
                    "unknown"
                  ) : (
                    "—"
                  )}
                </TableCell>
              </TableRow>,
              !switched && c.notes.length > 0 ? (
                <TableRow key={`${c.clusterId}-why`} className="hover:bg-transparent">
                  <TableCell
                    colSpan={8}
                    className="pt-0 pb-3 text-xs whitespace-normal text-muted-foreground"
                  >
                    Why the current model stays: {c.notes.join("; ")}
                    {c.closest ? ` (closest candidate: ${c.closest.modelId})` : ""}.
                  </TableCell>
                </TableRow>
              ) : null,
            ];
          })}
        </TableBody>
      </Table>
    </div>
  );
}
