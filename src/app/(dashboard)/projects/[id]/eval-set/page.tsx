import { TriangleAlert } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionButton } from "@/components/app/action-button";
import { CaseFlags } from "@/components/app/case-flags";
import { JobProgress } from "@/components/app/job-progress";
import { EmptyState, PageHeader, PageSkeleton } from "@/components/app/page";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { SAMPLE_DEFAULTS } from "@/core/sample/types";
import { getEvalSet } from "@/db/evalSet";
import { getProjectOverview } from "@/db/pipeline";
import { evalCasePrompts } from "@/db/views";
import { plural } from "@/lib/format";
import { pageDb } from "@/lib/pageData";
import { cn } from "@/lib/utils";

const STRATUM_HELP = {
  typical: "Typical: close to the cluster centre",
  diverse: "Diverse: spread across the cluster",
  hard: "Hard: long, multi-turn or tool-heavy",
};

async function Content({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const db = await pageDb();
  const o = getProjectOverview(db, id);
  if (!o) notFound();
  const job = o.jobs.sample;
  const running = o.steps.evalSet === "running" && job ? job.id : null;
  const { clusters, cases } = getEvalSet(db, id);
  const hasCases = o.counts.cases > 0;

  const header = (
    <PageHeader
      title="Eval set"
      description={`Requests sampled from each task: mostly typical ones, some spread out, a few hard ones. Up to ${SAMPLE_DEFAULTS.maxCases} per task; ${SAMPLE_DEFAULTS.minCases} or more are needed for a recommendation.`}
      actions={
        hasCases && !running ? (
          <>
            <ActionButton
              url={`/api/projects/${id}/sample`}
              variant="outline"
              confirm="Re-sampling replaces cases that are not pinned. Continue?"
            >
              Re-sample
            </ActionButton>
            <a
              href={`/api/projects/${id}/eval-set.jsonl`}
              className={buttonVariants({ variant: "outline" })}
              download
            >
              Download JSONL
            </a>
            <Link href={`/projects/${id}/runs/new`} className={buttonVariants()}>
              Next: run models
            </Link>
          </>
        ) : null
      }
    />
  );

  if (running) {
    return (
      <>
        {header}
        <JobProgress jobId={running} title="Sampling eval cases" />
      </>
    );
  }
  if (!hasCases) {
    return (
      <>
        {header}
        {job?.status === "failed" ? (
          <p role="alert" className="text-sm text-fail">
            Sampling failed: {job.error ?? "unknown error"}
          </p>
        ) : null}
        {o.counts.clusters === 0 ? (
          <EmptyState
            title="No tasks yet"
            action={
              <Link href={`/projects/${id}/clusters`} className={buttonVariants()}>
                Go to the traffic map
              </Link>
            }
          >
            The eval set is sampled per task, so cluster the logs first.
          </EmptyState>
        ) : (
          <EmptyState
            title="Ready to sample"
            action={
              <ActionButton url={`/api/projects/${id}/sample`}>Build the eval set</ActionButton>
            }
          >
            Picks representative requests from each of your {plural(o.counts.clusters, "task")}.
          </EmptyState>
        )}
      </>
    );
  }

  const prompts = evalCasePrompts(db, id);
  return (
    <>
      {header}
      <p className="text-sm text-muted-foreground">
        <strong>Pin</strong> a case to keep it when you re-sample. <strong>Exclude</strong> a case
        that should not count (bad log, test traffic); it will not be picked again.
      </p>
      {clusters.map((c) => {
        const mine = cases.filter((e) => e.clusterId === c.clusterId);
        return (
          <details
            key={c.clusterId}
            open={clusters.length <= 3}
            className="rounded-xl ring-1 ring-foreground/10"
          >
            <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 p-4">
              <span className="font-medium">{c.label}</span>
              <span className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                {plural(c.cases, "case")} · {c.byStratum.typical} typical · {c.byStratum.diverse}{" "}
                diverse · {c.byStratum.hard} hard
                {c.tooSmall ? (
                  <span className="inline-flex items-center gap-1 text-fail">
                    <TriangleAlert aria-hidden className="size-4" />
                    Too few to judge (needs {SAMPLE_DEFAULTS.minCases})
                  </span>
                ) : null}
              </span>
            </summary>
            <div className="overflow-x-auto border-t">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-12">#</TableHead>
                    <TableHead className="w-28">Type</TableHead>
                    <TableHead>User prompt</TableHead>
                    <TableHead className="w-48 text-right">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {mine.map((e) => (
                    <TableRow key={e.id} className={cn(e.excluded && "text-muted-foreground")}>
                      <TableCell className="tabular-nums">{e.rank + 1}</TableCell>
                      <TableCell>
                        <span className="flex flex-wrap gap-1">
                          <Badge variant="outline" title={STRATUM_HELP[e.stratum]}>
                            {e.stratum}
                          </Badge>
                          {e.pinned ? <Badge variant="secondary">pinned</Badge> : null}
                          {e.excluded ? <Badge variant="destructive">excluded</Badge> : null}
                        </span>
                      </TableCell>
                      <TableCell
                        className={cn("max-w-md whitespace-normal", e.excluded && "line-through")}
                      >
                        {prompts.get(e.id) || "(no user text)"}
                      </TableCell>
                      <TableCell>
                        <CaseFlags
                          projectId={id}
                          caseId={e.id}
                          pinned={e.pinned}
                          excluded={e.excluded}
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </details>
        );
      })}
    </>
  );
}

export default function EvalSetPage({ params }: PageProps<"/projects/[id]/eval-set">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content params={params} />
    </Suspense>
  );
}
