import type { ProjectOverview, StepState } from "@/db/pipeline";
import { plural } from "./format";

export type NavStep = { key: string; label: string; href: string; state: StepState; hint: string };

/** The pipeline steps shown in the sidebar, with where each one links. */
export function navSteps(o: ProjectOverview): NavStep[] {
  const base = `/projects/${o.project.id}`;
  return [
    {
      key: "upload",
      label: "Upload logs",
      href: `${base}/upload`,
      state: o.steps.upload,
      hint: o.counts.records > 0 ? plural(o.counts.records, "record") : "JSONL file",
    },
    {
      key: "clusters",
      label: "Traffic map",
      href: `${base}/clusters`,
      state: o.steps.clusters,
      hint: o.counts.clusters > 0 ? plural(o.counts.clusters, "task") : "Group requests into tasks",
    },
    {
      key: "eval-set",
      label: "Eval set",
      href: `${base}/eval-set`,
      state: o.steps.evalSet,
      hint: o.counts.cases > 0 ? plural(o.counts.cases, "case") : "Sample cases per task",
    },
    {
      key: "run",
      label: "Run models",
      href: o.latestRun ? `${base}/runs/${o.latestRun.id}` : `${base}/runs/new`,
      state: o.steps.run,
      hint: o.counts.runs > 0 ? plural(o.counts.runs, "run") : "Replay on cheaper models",
    },
    {
      key: "report",
      label: "Report",
      href: o.latestDoneRun ? `${base}/runs/${o.latestDoneRun.id}/report` : `${base}/runs/new`,
      state: o.steps.report,
      hint: o.latestDoneRun ? "Savings and exports" : "After a finished run",
    },
  ];
}

/** Where to send someone who opens the project: the first step that is not done. */
export function nextStepHref(o: ProjectOverview): string {
  const base = `/projects/${o.project.id}`;
  if (o.counts.records === 0 || o.steps.upload === "running") return `${base}/upload`;
  if (o.counts.clusters === 0 || o.steps.clusters === "running") return `${base}/clusters`;
  if (o.counts.cases === 0 || o.steps.evalSet === "running") return `${base}/eval-set`;
  if (o.latestDoneRun && o.latestRun?.id === o.latestDoneRun.id)
    return `${base}/runs/${o.latestDoneRun.id}/report`;
  if (o.latestRun) return `${base}/runs/${o.latestRun.id}`;
  return `${base}/runs/new`;
}
