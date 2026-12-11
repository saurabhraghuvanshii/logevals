import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { estimateRunCost } from "@/core/replay/estimate";
import { getDb } from "@/db";
import { createRun, estimateInputs, listRuns } from "@/db/runs";
import { projects, runs } from "@/db/schema";
import { jsonError, parseBody } from "@/lib/api";
import { getEnv } from "@/lib/env";
import { loadModelProfile } from "@/lib/models";
import { enqueueJob } from "@/worker/queue";

const createSchema = z.object({
  /** Candidate model IDs; default: every candidate in the active model profile. */
  candidates: z.array(z.string().min(1)).min(1).optional(),
  qualityBar: z.number().min(0).max(1).optional(),
  /** Replay the incumbent too, so latency is compared under the same conditions. */
  rerunIncumbent: z.boolean().default(true),
  /** Required when the estimate is above RUN_BUDGET_USD. */
  confirm: z.boolean().default(false),
});

export async function GET(_request: Request, ctx: RouteContext<"/api/projects/[id]/runs">) {
  const { id } = await ctx.params;
  return NextResponse.json({ runs: listRuns(getDb(), id) });
}

/** Creates a run of the candidates over the project's eval set and queues the replays. */
export async function POST(request: Request, ctx: RouteContext<"/api/projects/[id]/runs">) {
  const { id } = await ctx.params;
  const db = getDb();
  const project = db.select().from(projects).where(eq(projects.id, id)).get();
  if (!project) return jsonError(404, "Project not found");
  const body = await parseBody(request, createSchema, { optional: true });
  if (!body.ok) return body.response;

  const env = getEnv();
  const profile = loadModelProfile(env.MODEL_PROFILE);
  if (!profile.incumbent || profile.candidates.length === 0) {
    return jsonError(
      409,
      profile.name === "real"
        ? "No models configured. Fill models.config.ts (or set MODEL_PROFILE=mock)."
        : "The mock profile has no incumbent or candidates.",
    );
  }
  const wanted = body.data.candidates ?? profile.candidates.map((m) => m.id);
  const unknown = wanted.filter((w) => !profile.candidates.some((m) => m.id === w));
  if (unknown.length > 0) {
    return jsonError(400, `Not candidates in the ${profile.name} profile: ${unknown.join(", ")}`);
  }
  if (wanted.includes(env.JUDGE_MODEL)) {
    return jsonError(400, `The judge model ${env.JUDGE_MODEL} cannot also be a candidate`);
  }
  const models = [
    ...(body.data.rerunIncumbent ? [profile.incumbent] : []),
    ...profile.candidates.filter((m) => wanted.includes(m.id)),
  ];

  const cases = estimateInputs(db, id);
  if (cases.length === 0) return jsonError(409, "No eval set yet. Run sampling first.");
  const estimate = estimateRunCost(cases, models);
  if (estimate.totalUsd > env.RUN_BUDGET_USD && !body.data.confirm) {
    return jsonError(409, "Estimated cost is above RUN_BUDGET_USD. Send confirm: true to run it.", {
      estimate,
      budgetUsd: env.RUN_BUDGET_USD,
    });
  }

  const runId = createRun(db, {
    projectId: id,
    profile: profile.name,
    qualityBar: body.data.qualityBar ?? env.QUALITY_BAR,
    rerunIncumbent: body.data.rerunIncumbent,
    estimateUsd: estimate.totalUsd,
    pricesAsOf: profile.catalog.syncedAt,
    models,
  });
  const jobId = enqueueJob(db, "replay", { runId });
  db.update(runs).set({ jobId }).where(eq(runs.id, runId)).run();
  return NextResponse.json({ runId, jobId, estimate }, { status: 201 });
}
