import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PageHeader, PageSkeleton } from "@/components/app/page";
import { RunMonitor } from "@/components/app/run-monitor";
import { getRunStatus } from "@/db/runs";
import { dateTime, usd } from "@/lib/format";
import { pageDb } from "@/lib/pageData";
import { runStatusSchema } from "@/lib/runStatus";

async function Content({ params }: { params: Promise<{ id: string; runId: string }> }) {
  const { id, runId } = await params;
  const status = getRunStatus(await pageDb(), runId);
  if (!status || status.run.projectId !== id) notFound();
  // The same shape the poller reads from /api/runs/:id.
  const initial = runStatusSchema.parse(JSON.parse(JSON.stringify(status)));
  return (
    <>
      <PageHeader
        title={`Run ${runId}`}
        description={`Started ${dateTime(status.run.startedAt ?? status.run.createdAt)} · estimated ${usd(status.run.estimateUsd)} · ${status.models.length} models · ${status.run.profile} profile`}
      />
      <RunMonitor projectId={id} initial={initial} />
    </>
  );
}

export default function RunPage({ params }: PageProps<"/projects/[id]/runs/[runId]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content params={params} />
    </Suspense>
  );
}
