import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { EmptyState, PageHeader, PageSkeleton } from "@/components/app/page";
import { VerdictLabel } from "@/components/app/status";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { getRunScores, listScores } from "@/db/scores";
import { evalCasePrompts } from "@/db/views";
import { pageDb } from "@/lib/pageData";
import { runs } from "@/db/schema";
import { eq } from "drizzle-orm";

const METHOD_LABEL: Record<string, string> = {
  identical: "identical answer",
  hard_check: "failed a hard check",
  label_match: "label compared",
  exact_match: "exact match",
  judge: "judge",
  unsupported: "could not run",
};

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
  const run = db.select({ projectId: runs.projectId }).from(runs).where(eq(runs.id, runId)).get();
  if (!run || run.projectId !== id) notFound();
  const stats = getRunScores(db, runId);
  if (!stats) notFound();
  const clusterId = typeof sp.clusterId === "string" ? sp.clusterId : "";
  const modelId = typeof sp.modelId === "string" ? sp.modelId : "";
  const verdict = typeof sp.verdict === "string" ? sp.verdict : "";
  const rows = listScores(db, runId, {
    ...(clusterId ? { clusterId } : {}),
    ...(modelId ? { modelId } : {}),
  }).filter((r) => !verdict || (r.overrideVerdict ?? r.verdict) === verdict);
  const prompts = evalCasePrompts(db, id);
  const clusterOptions = [
    ...new Map(stats.groups.map((g) => [g.clusterId, g.clusterLabel ?? g.clusterId])),
  ];
  const label = new Map(clusterOptions);
  const select = "h-8 rounded-lg border border-input bg-transparent px-2 text-sm";
  return (
    <>
      <PageHeader
        title="Scored cases"
        description="Each candidate answer against your current model's. Open a case to see both answers and override the verdict."
        actions={
          <Link href={`/projects/${id}/runs/${runId}/report`} className="text-sm underline">
            Back to the report
          </Link>
        }
      />
      <form className="flex flex-wrap items-end gap-3" method="get">
        <label className="flex flex-col gap-1 text-sm">
          Task
          <select name="clusterId" defaultValue={clusterId} className={select}>
            <option value="">All tasks</option>
            {clusterOptions.map(([cid, l]) => (
              <option key={cid} value={cid}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Model
          <select name="modelId" defaultValue={modelId} className={select}>
            <option value="">All candidates</option>
            {stats.candidates.map((c) => (
              <option key={c.modelId} value={c.modelId}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Verdict
          <select name="verdict" defaultValue={verdict} className={select}>
            <option value="">Any</option>
            <option value="worse">Worse</option>
            <option value="equal">Equal</option>
            <option value="better">Better</option>
          </select>
        </label>
        <Button type="submit" variant="outline">
          Filter
        </Button>
      </form>
      {rows.length === 0 ? (
        <EmptyState title="No scored cases match">Try another task, model or verdict.</EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Verdict</TableHead>
                <TableHead>Task</TableHead>
                <TableHead>Model</TableHead>
                <TableHead>How decided</TableHead>
                <TableHead>User prompt</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => {
                const failed = (r.hardChecks ?? []).filter((c) => !c.passed).map((c) => c.name);
                return (
                  <TableRow key={r.id}>
                    <TableCell>
                      <Link
                        href={`/projects/${id}/runs/${runId}/cases/${r.id}`}
                        className="underline-offset-4 hover:underline"
                      >
                        <VerdictLabel verdict={r.overrideVerdict ?? r.verdict} />
                      </Link>
                      {r.overrideVerdict ? (
                        <span className="block text-xs text-muted-foreground">overridden</span>
                      ) : null}
                    </TableCell>
                    <TableCell>{label.get(r.clusterId) ?? r.clusterId}</TableCell>
                    <TableCell className="font-mono text-xs">{r.modelId}</TableCell>
                    <TableCell className="text-sm">
                      {r.judgeError
                        ? "judge error"
                        : (METHOD_LABEL[r.method ?? ""] ?? r.method ?? "—")}
                      {failed.length > 0 ? (
                        <span className="block text-xs text-fail">{failed.join(", ")}</span>
                      ) : null}
                    </TableCell>
                    <TableCell className="max-w-md whitespace-normal text-sm">
                      <Link
                        href={`/projects/${id}/runs/${runId}/cases/${r.id}`}
                        className="hover:underline"
                      >
                        {prompts.get(r.evalCaseId) || "(no user text)"}
                      </Link>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </>
  );
}

export default function CasesPage({
  params,
  searchParams,
}: PageProps<"/projects/[id]/runs/[runId]/cases">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content params={params} searchParams={searchParams} />
    </Suspense>
  );
}
