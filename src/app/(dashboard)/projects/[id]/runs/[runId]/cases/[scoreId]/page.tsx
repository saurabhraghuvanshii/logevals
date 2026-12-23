import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ConversationView, AnswerView } from "@/components/app/message-view";
import { OverrideControl } from "@/components/app/override-control";
import { PageHeader, PageSkeleton, Section } from "@/components/app/page";
import { PassFail, VerdictLabel } from "@/components/app/status";
import { Badge } from "@/components/ui/badge";
import { getCaseDetail } from "@/db/views";
import { METHOD_LABEL, ms, usd } from "@/lib/format";
import { pageDb } from "@/lib/pageData";

async function Content({
  params,
}: {
  params: Promise<{ id: string; runId: string; scoreId: string }>;
}) {
  const { id, runId, scoreId } = await params;
  const n = Number(scoreId);
  if (!Number.isInteger(n) || n <= 0) notFound();
  const d = getCaseDetail(await pageDb(), runId, n);
  if (!d || d.projectId !== id) notFound();
  const s = d.score;
  const final = s.overrideVerdict ?? s.verdict;
  const listHref = `/projects/${id}/runs/${runId}/cases?${new URLSearchParams({ clusterId: d.clusterId, modelId: d.modelId }).toString()}`;
  return (
    <>
      <PageHeader
        title={d.clusterLabel ?? "Scored case"}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <Badge variant="outline">{d.stratum}</Badge>
            <span className="font-mono text-xs">{d.modelId}</span> vs your logged
            <span className="font-mono text-xs">{d.incumbentModel}</span>
          </span>
        }
        actions={
          <Link href={listHref} className="text-sm underline">
            All cases for this task and model
          </Link>
        }
      />

      <div className="rounded-xl bg-muted p-4">
        <p className="text-xs text-muted-foreground">User asked</p>
        <p className="text-base">{d.prompt || "(no user text)"}</p>
      </div>

      <div className="flex flex-wrap items-center gap-4 rounded-xl p-4 ring-1 ring-foreground/10">
        <div>
          <p className="text-xs text-muted-foreground">Verdict for the candidate</p>
          <VerdictLabel verdict={final} />
        </div>
        {s.overrideVerdict ? (
          <p className="text-sm text-muted-foreground">
            Overridden by a reviewer (judge said {s.verdict ?? "nothing"})
            {s.overrideNote ? `: “${s.overrideNote}”` : ""}.
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">
            Decided by: {s.method ? (METHOD_LABEL[s.method] ?? s.method) : "not scored yet"}
          </p>
        )}
        <p className="text-sm text-muted-foreground">
          Candidate cost {usd(d.costUsd)} · {ms(d.totalMs)}
        </p>
      </div>
      {d.droppedParams.length > 0 ? (
        <p role="note" className="rounded-lg border border-dashed px-3 py-2 text-sm">
          The candidate did not get these request fields (the model rejects them):{" "}
          <span className="font-mono">{d.droppedParams.join(", ")}</span>. Differences may come from
          that rather than the model.
        </p>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Current model's answer (reference)">
          <div className="rounded-xl p-4 ring-1 ring-foreground/10">
            <AnswerView output={d.incumbentOutput} />
          </div>
        </Section>
        <Section title="Candidate's answer">
          <div className="rounded-xl p-4 ring-1 ring-foreground/10">
            {d.replayStatus === "skipped" ? (
              <p className="text-sm text-muted-foreground">
                Not run: {d.skipReason ?? "unsupported"}
              </p>
            ) : (
              <AnswerView output={d.candidateOutput} />
            )}
          </div>
        </Section>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Hard checks">
          {s.hardChecks.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No deterministic checks apply to this task.
            </p>
          ) : (
            <ul className="space-y-1">
              {s.hardChecks.map((c) => (
                <li key={c.name} className="flex flex-wrap items-baseline gap-2 text-sm">
                  <PassFail passed={c.passed} />
                  <span className="font-mono text-xs">{c.name}</span>
                  {c.detail ? <span className="text-muted-foreground">{c.detail}</span> : null}
                </li>
              ))}
            </ul>
          )}
        </Section>
        <Section title="Judge">
          {s.judgeError ? (
            <p role="alert" className="text-sm text-fail">
              Judge error: {s.judgeError}
            </p>
          ) : null}
          {s.judgeVotes && s.judgeVotes.length > 0 ? (
            <ol className="space-y-2 text-sm">
              {s.judgeVotes.map((v, i) => {
                const verdict =
                  v.winner === "tie"
                    ? "tie"
                    : v.winner === v.candidateIs
                      ? "candidate"
                      : "current model";
                return (
                  <li key={i} className="rounded-lg p-3 ring-1 ring-foreground/10">
                    <p className="text-xs font-medium text-muted-foreground">
                      Call {i + 1} (candidate shown as {v.candidateIs}):{" "}
                      {verdict === "tie" ? "tie" : `${verdict} wins`}
                    </p>
                    <p>{v.reason}</p>
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="text-sm text-muted-foreground">
              {s.reasoning ?? "The judge was not needed for this case."}
            </p>
          )}
          {s.judgeModel ? (
            <p className="text-xs text-muted-foreground">Judge model: {s.judgeModel}</p>
          ) : null}
        </Section>
      </div>

      <Section title="Override">
        <div className="max-w-md">
          <OverrideControl scoreId={s.id} current={s.overrideVerdict} note={s.overrideNote} />
        </div>
      </Section>

      <Section title="Request">
        <ConversationView messages={d.request.messages} />
        {d.request.tools && d.request.tools.length > 0 ? (
          <p className="text-sm text-muted-foreground">
            Tools offered: {d.request.tools.map((t) => t.function.name).join(", ")}
          </p>
        ) : null}
      </Section>
    </>
  );
}

export default function CasePage({
  params,
}: PageProps<"/projects/[id]/runs/[runId]/cases/[scoreId]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content params={params} />
    </Suspense>
  );
}
