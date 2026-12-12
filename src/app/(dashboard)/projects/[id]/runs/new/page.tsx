import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { NewRunForm, type RunModelOption } from "@/components/app/new-run-form";
import { EmptyState, PageHeader, PageSkeleton, Section } from "@/components/app/page";
import { RunStatus } from "@/components/app/status";
import { buttonVariants } from "@/components/ui/button";
import { estimateRunCost } from "@/core/replay/estimate";
import { getProjectOverview } from "@/db/pipeline";
import { estimateInputs } from "@/db/runs";
import { dateTime } from "@/lib/format";
import { getEnv } from "@/lib/env";
import { loadModelProfile } from "@/lib/models";
import { pageDb } from "@/lib/pageData";

const PROFILE_NOTE = {
  mock: "Mock profile: synthetic models and prices from the local mock gateway. Reports will say so.",
  direct: "Direct profile: calls the Claude API; cost is list price times tokens.",
  real: "RouterPlus profile: replays go through the gateway; cost is the gateway's usage.cost.",
};

async function Content({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const db = await pageDb();
  const o = getProjectOverview(db, id);
  if (!o) notFound();
  const header = (
    <PageHeader
      title="Run models"
      description="Replay the eval set on cheaper models with only the model changed, then score each answer against your current model's."
    />
  );
  if (o.counts.cases === 0) {
    return (
      <>
        {header}
        <EmptyState
          title="No eval set yet"
          action={
            <Link href={`/projects/${id}/eval-set`} className={buttonVariants()}>
              Go to the eval set
            </Link>
          }
        >
          A run replays the eval set, so build it first.
        </EmptyState>
      </>
    );
  }
  const env = getEnv();
  const profile = loadModelProfile(env.MODEL_PROFILE);
  const candidates = profile.candidates.filter((m) => m.id !== env.JUDGE_MODEL);
  if (!profile.incumbent || candidates.length === 0) {
    return (
      <>
        {header}
        <EmptyState title="No models configured">
          Set the incumbent and candidates for the {profile.name} profile (models.config.ts,
          models.mock.config.ts or models.direct.config.ts).
        </EmptyState>
      </>
    );
  }
  const estimate = estimateRunCost(estimateInputs(db, id), [profile.incumbent, ...candidates]);
  const option = (m: typeof profile.incumbent): RunModelOption => {
    const e = estimate.perModel.find((p) => p.modelId === m.id);
    return {
      id: m.id,
      label: m.label,
      inputPricePerMTok: m.inputPricePerMTok,
      outputPricePerMTok: m.outputPricePerMTok,
      estimateUsd: e?.usd ?? null,
      calls: e?.calls ?? 0,
    };
  };
  return (
    <>
      {header}
      <p className="text-sm text-muted-foreground">{PROFILE_NOTE[profile.name]}</p>
      <NewRunForm
        projectId={id}
        incumbent={option(profile.incumbent)}
        candidates={candidates.map(option)}
        defaultBar={env.QUALITY_BAR}
        budgetUsd={env.RUN_BUDGET_USD}
        judgeModel={env.JUDGE_MODEL}
      />
      {o.runs.length > 0 ? (
        <Section title="Earlier runs">
          <ul className="divide-y rounded-xl ring-1 ring-foreground/10">
            {o.runs.map((r) => (
              <li key={r.id}>
                <Link
                  href={`/projects/${id}/runs/${r.id}${r.status === "done" ? "/report" : ""}`}
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm hover:bg-muted"
                >
                  <span className="font-mono">{r.id}</span>
                  <span className="flex items-center gap-3">
                    <span className="text-muted-foreground">{dateTime(r.createdAt)}</span>
                    <RunStatus status={r.status} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </>
  );
}

export default function NewRunPage({ params }: PageProps<"/projects/[id]/runs/new">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content params={params} />
    </Suspense>
  );
}
