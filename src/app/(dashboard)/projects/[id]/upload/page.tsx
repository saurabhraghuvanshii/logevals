import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionButton } from "@/components/app/action-button";
import { PageHeader, PageSkeleton, Section, Stat } from "@/components/app/page";
import { UploadPanel } from "@/components/app/upload-panel";
import { buttonVariants } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { getProjectOverview } from "@/db/pipeline";
import { int } from "@/lib/format";
import { pageDb } from "@/lib/pageData";
import { describeProgress, ingestRejections, REJECT_REASON_HELP } from "@/lib/progress";

const EXAMPLE_FLAT = `{"id":"req_1","timestamp":"2026-11-27T10:10:34Z","model":"gpt-5","messages":[{"role":"system","content":"Classify the ticket."},{"role":"user","content":"I was charged twice"}],"output":"billing","usage":{"prompt_tokens":42,"completion_tokens":1},"latency_ms":640}`;
const EXAMPLE_WRAPPED = `{"id":"req_2","timestamp":1764238234,"request":{"model":"gpt-5","messages":[...],"tools":[...]},"response":{"choices":[{"message":{"role":"assistant","content":null,"tool_calls":[...]}}],"usage":{"prompt_tokens":310,"completion_tokens":24}}}`;

function FormatHelp() {
  return (
    <details className="rounded-xl p-4 text-sm ring-1 ring-foreground/10">
      <summary className="cursor-pointer font-medium">What format should the file be in?</summary>
      <div className="mt-3 space-y-3 text-muted-foreground">
        <p>
          One JSON object per line (JSONL), each an OpenAI chat call your app made. Two shapes are
          accepted: flat (<code>messages</code> + <code>output</code>) or wrapped (
          <code>request</code> + <code>response</code>, as logged by most gateways).
        </p>
        <pre className="overflow-x-auto rounded-lg bg-muted p-3 text-xs text-foreground">
          {EXAMPLE_FLAT}
        </pre>
        <pre className="overflow-x-auto rounded-lg bg-muted p-3 text-xs text-foreground">
          {EXAMPLE_WRAPPED}
        </pre>
        <p>
          <code>timestamp</code> lets us project monthly volume and peaks. <code>usage</code> and{" "}
          <code>latency_ms</code> are optional; tokens are estimated when missing. Duplicate
          requests are kept once. Lines we cannot use are counted by reason below, never stored.
        </p>
      </div>
    </details>
  );
}

async function Content({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const o = getProjectOverview(await pageDb(), id);
  if (!o) notFound();
  const job = o.jobs.ingest;
  const active = job && (job.status === "queued" || job.status === "running") ? job.id : null;
  const rejections = job && !active ? ingestRejections(job.progress) : [];
  const last = job && !active ? describeProgress(job.progress) : null;
  const clusterRunning = o.steps.clusters === "running";
  return (
    <>
      <PageHeader
        title="Upload logs"
        description="Add a JSONL file of production LLM calls. You can upload more than one file; duplicates are skipped."
        actions={
          o.counts.records > 0 && !active ? (
            o.counts.clusters === 0 && !clusterRunning ? (
              <ActionButton url={`/api/projects/${id}/cluster`} then={`/projects/${id}/clusters`}>
                Next: find task clusters
              </ActionButton>
            ) : (
              <Link href={`/projects/${id}/clusters`} className={buttonVariants()}>
                Next: traffic map
              </Link>
            )
          ) : null
        }
      />
      <UploadPanel projectId={id} redact={o.project.redact} activeJobId={active} />
      <FormatHelp />
      {o.counts.records > 0 ? (
        <Section title="Stored records">
          <div className="grid gap-3 sm:grid-cols-3">
            <Stat label="Records in this project" value={int(o.counts.records)} />
            {last?.detail && job?.status === "done" ? (
              <Stat label="Last upload" value="Finished" hint={last.detail} />
            ) : null}
          </div>
        </Section>
      ) : null}
      {job?.status === "failed" ? (
        <p role="alert" className="text-sm text-fail">
          The last upload failed: {job.error ?? "unknown error"}
        </p>
      ) : null}
      {rejections.length > 0 ? (
        <Section
          title="Rejected lines in the last upload"
          description="These lines were skipped. Fix them at the source and upload again if they matter."
        >
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Reason</TableHead>
                <TableHead>What it means</TableHead>
                <TableHead className="text-right">Lines</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rejections.map((r) => (
                <TableRow key={r.reason}>
                  <TableCell className="font-mono text-xs">{r.reason}</TableCell>
                  <TableCell>{REJECT_REASON_HELP[r.reason] ?? "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{int(r.count)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Section>
      ) : null}
    </>
  );
}

export default function UploadPage({ params }: PageProps<"/projects/[id]/upload">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content params={params} />
    </Suspense>
  );
}
