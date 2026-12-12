import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionButton } from "@/components/app/action-button";
import { MergeCluster, RenameCluster } from "@/components/app/cluster-actions";
import { JobProgress } from "@/components/app/job-progress";
import { EmptyState, PageHeader, PageSkeleton, Section } from "@/components/app/page";
import { ClusterScatter } from "@/components/charts/cluster-scatter";
import { clusterColor } from "@/components/charts/colors";
import { TrafficShareChart } from "@/components/charts/traffic-share";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { listClusters } from "@/db/clusters";
import { getProjectOverview } from "@/db/pipeline";
import { clusterExamples, scatterPoints } from "@/db/views";
import { pct, plural } from "@/lib/format";
import { pageDb } from "@/lib/pageData";

const LABEL_SOURCE = { model: "named by model", fallback: "auto-named", manual: "named by you" };
const TASK_KIND = {
  chat: "Chat",
  extraction: "Extraction",
  classification: "Classification",
  tool_call: "Tool calls",
  other: "Other",
};

async function Content({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const db = await pageDb();
  const o = getProjectOverview(db, id);
  if (!o) notFound();
  const job = o.jobs.cluster;
  const running = o.steps.clusters === "running" && job ? job.id : null;
  const clusters = listClusters(db, id);

  const header = (
    <PageHeader
      title="Traffic map"
      description="Your requests grouped into task types. Rename tasks so the report reads well, and merge any that are really the same task."
      actions={
        clusters.length > 0 && !running ? (
          <>
            <ActionButton
              url={`/api/projects/${id}/cluster`}
              variant="outline"
              confirm="Re-clustering replaces these tasks, their names and the eval set's task links. Continue?"
            >
              Re-cluster
            </ActionButton>
            {o.counts.cases === 0 ? (
              <ActionButton url={`/api/projects/${id}/sample`} then={`/projects/${id}/eval-set`}>
                Next: build the eval set
              </ActionButton>
            ) : (
              <Link href={`/projects/${id}/eval-set`} className={buttonVariants()}>
                Next: eval set
              </Link>
            )}
          </>
        ) : null
      }
    />
  );

  if (running) {
    return (
      <>
        {header}
        <JobProgress jobId={running} title="Finding task clusters" />
        <p className="text-sm text-muted-foreground">
          The first run downloads a small local embedding model (about 23 MB). Nothing leaves this
          machine except the cluster-naming calls.
        </p>
      </>
    );
  }
  if (clusters.length === 0) {
    return (
      <>
        {header}
        {job?.status === "failed" ? (
          <p role="alert" className="text-sm text-fail">
            Clustering failed: {job.error ?? "unknown error"}
          </p>
        ) : null}
        {o.counts.records === 0 ? (
          <EmptyState
            title="No logs yet"
            action={
              <Link href={`/projects/${id}/upload`} className={buttonVariants()}>
                Upload logs
              </Link>
            }
          >
            Upload a JSONL file first; clustering needs requests to group.
          </EmptyState>
        ) : (
          <EmptyState
            title="Ready to group your requests"
            action={
              <ActionButton url={`/api/projects/${id}/cluster`}>Find task clusters</ActionButton>
            }
          >
            {plural(o.counts.records, "record")} will be embedded locally, grouped by similarity and
            named.
          </EmptyState>
        )}
      </>
    );
  }

  const examples = clusterExamples(db, id);
  const points = scatterPoints(db, id);
  const indexed = clusters.map((c, index) => ({ ...c, index }));
  return (
    <>
      {header}
      <div className="grid gap-6 xl:grid-cols-2">
        <Section title="Share of requests">
          <TrafficShareChart
            data={indexed.map((c) => ({ label: c.label, share: c.trafficShare, index: c.index }))}
          />
        </Section>
        {points.length > 0 ? (
          <Section title="Map of requests" description="Similar requests sit close together.">
            <ClusterScatter
              clusters={indexed.map((c) => ({
                id: c.id,
                label: c.label,
                index: c.index,
                points: points.filter((p) => p.clusterId === c.id),
              }))}
            />
          </Section>
        ) : null}
      </div>
      <Section title={`Tasks (${clusters.length})`}>
        <ul className="grid gap-3 md:grid-cols-2">
          {indexed.map((c) => (
            <li key={c.id} className="flex flex-col gap-3 rounded-xl p-4 ring-1 ring-foreground/10">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  <h3 className="flex items-center gap-2 font-medium">
                    <span
                      aria-hidden
                      className="inline-block size-3 shrink-0 rounded-full"
                      style={{ background: clusterColor(c.index) }}
                    />
                    {c.index + 1}. {c.label}
                  </h3>
                  {c.description ? (
                    <p className="text-sm text-muted-foreground">{c.description}</p>
                  ) : null}
                </div>
                <span className="shrink-0 text-lg font-semibold tabular-nums">
                  {pct(c.trafficShare)}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Badge variant="secondary">{TASK_KIND[c.taskKind]}</Badge>
                <Badge variant="outline">{plural(c.size, "request")}</Badge>
                <Badge variant="outline">{LABEL_SOURCE[c.labelSource]}</Badge>
              </div>
              {(examples.get(c.id) ?? []).length > 0 ? (
                <div className="space-y-1">
                  <p className="text-xs font-medium text-muted-foreground">Example prompts</p>
                  <ul className="space-y-1 text-sm">
                    {(examples.get(c.id) ?? []).map((e, i) => (
                      <li key={i} className="rounded-md bg-muted px-2 py-1">
                        {e}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <div className="mt-auto flex gap-1">
                <RenameCluster projectId={id} cluster={c} />
                <MergeCluster
                  projectId={id}
                  cluster={c}
                  others={clusters.filter((x) => x.id !== c.id)}
                />
              </div>
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}

export default function ClustersPage({ params }: PageProps<"/projects/[id]/clusters">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content params={params} />
    </Suspense>
  );
}
