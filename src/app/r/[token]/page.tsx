import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PageSkeleton } from "@/components/app/page";
import { PrintButton } from "@/components/report/print-button";
import { ReportView } from "@/components/report/report-view";
import { runIdForShareToken } from "@/db/pipeline";
import { pageDb } from "@/lib/pageData";
import { reportFromParams } from "@/lib/report";

export const metadata: Metadata = {
  title: "Savings report",
  robots: { index: false, follow: false },
};

/**
 * Read-only report for a share token. It renders only the `Report` (aggregates,
 * task names, generated notes) at the run's own bar: no case links, no prompts
 * or answers, no settings from the URL.
 */
async function Shared({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const db = await pageDb();
  const runId = runIdForShareToken(db, token);
  if (!runId) notFound();
  const result = reportFromParams(db, runId, {});
  if ("status" in result) notFound();
  return <ReportView report={result.report} />;
}

export default function SharePage({ params }: PageProps<"/r/[token]">) {
  return (
    <main className="mx-auto w-full max-w-6xl flex-1 space-y-6 px-4 py-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Model routing savings report</h1>
          <p className="text-sm text-muted-foreground">
            Shared read-only. Built by logs-to-evals from production logs; no prompts or answers are
            shown.
          </p>
        </div>
        <div className="print:hidden">
          <PrintButton />
        </div>
      </div>
      <Suspense fallback={<PageSkeleton label="Loading the report" />}>
        <Shared params={params} />
      </Suspense>
    </main>
  );
}
