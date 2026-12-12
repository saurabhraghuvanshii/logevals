import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PageHeader, PageSkeleton, Section } from "@/components/app/page";
import { PrintButton } from "@/components/report/print-button";
import { ReportControls } from "@/components/report/report-controls";
import { ReportView, SENSITIVITY_BARS } from "@/components/report/report-view";
import { ShareLink } from "@/components/report/share-link";
import { buttonVariants } from "@/components/ui/button";
import { runs } from "@/db/schema";
import { eq } from "drizzle-orm";
import { dateTime } from "@/lib/format";
import { pageDb } from "@/lib/pageData";
import { reportFromParams } from "@/lib/report";

const EXPORTS = [
  { file: "report.md", label: "Report (Markdown)" },
  { file: "routing.json", label: "routing.json (any gateway)" },
  { file: "routerplus-policies.json", label: "RouterPlus routing policies" },
  { file: "router.ts", label: "router.ts (client helper)" },
];

async function Content({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; runId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id, runId } = await params;
  const sp = await searchParams;
  const db = await pageDb();
  const run = db.select().from(runs).where(eq(runs.id, runId)).get();
  if (!run || run.projectId !== id) notFound();
  const flat = Object.fromEntries(
    Object.entries(sp).flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : [])),
  );
  const result = reportFromParams(db, runId, flat);
  if ("status" in result) {
    if (result.status === 404) notFound();
    return (
      <p role="alert" className="text-sm text-fail">
        {result.message}.{" "}
        <Link href={`/projects/${id}/runs/${runId}/report`} className="underline">
          Reset settings
        </Link>
      </p>
    );
  }
  const { report, query } = result;
  const qs = new URLSearchParams({
    bar: report.settings.qualityBar.toFixed(2),
    strict: String(report.settings.strict),
    ...(query.monthlyVolume ? { monthlyVolume: String(query.monthlyVolume) } : {}),
  }).toString();
  return (
    <>
      <PageHeader
        title="Savings report"
        description={`Run ${runId} · finished ${dateTime(run.finishedAt)} · prices as of ${run.pricesAsOf.slice(0, 10)}`}
        actions={<PrintButton />}
      />
      {run.status !== "done" ? (
        <p role="note" className="rounded-lg border border-dashed px-3 py-2 text-sm">
          This run is {run.status === "cancelled" ? "paused" : run.status}; the report covers what
          has been scored so far.{" "}
          <Link href={`/projects/${id}/runs/${runId}`} className="underline">
            See the run
          </Link>
        </p>
      ) : null}
      <ReportView
        report={report}
        caseHref={(clusterId, modelId) =>
          `/projects/${id}/runs/${runId}/cases?${new URLSearchParams({ clusterId, modelId }).toString()}`
        }
        controls={
          <ReportControls
            bar={report.settings.qualityBar}
            strict={report.settings.strict}
            marks={SENSITIVITY_BARS}
            needsVolume={report.volume.source === "unavailable"}
            monthlyVolume={query.monthlyVolume ?? null}
          />
        }
        exports={
          <Section title="Export and share" className="print:hidden">
            <div className="flex flex-wrap gap-2">
              {EXPORTS.map((e) => (
                <a
                  key={e.file}
                  href={`/api/runs/${runId}/${e.file}?${qs}`}
                  className={buttonVariants({ variant: "outline" })}
                  download
                >
                  {e.label}
                </a>
              ))}
              <a
                href={`/api/projects/${id}/eval-set.jsonl`}
                className={buttonVariants({ variant: "outline" })}
                download
              >
                Eval set (Braintrust JSONL)
              </a>
            </div>
            <ShareLink runId={runId} initialPath={run.shareToken ? `/r/${run.shareToken}` : null} />
          </Section>
        }
      />
    </>
  );
}

export default function ReportPage({
  params,
  searchParams,
}: PageProps<"/projects/[id]/runs/[runId]/report">) {
  return (
    <Suspense fallback={<PageSkeleton label="Building the report" />}>
      <Content params={params} searchParams={searchParams} />
    </Suspense>
  );
}
