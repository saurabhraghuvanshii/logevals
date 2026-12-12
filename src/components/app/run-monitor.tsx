"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { callApi } from "@/lib/clientApi";
import { ms, usd } from "@/lib/format";
import { describeProgress } from "@/lib/progress";
import { runStatusSchema, type RunStatusView } from "@/lib/runStatus";
import { POLL_MS } from "./job-progress";
import { RunStatus } from "./status";

const ACTIVE = new Set(["queued", "running"]);

/** Live run status: polls `GET /api/runs/:id` every 2 s while the run is active. */
export function RunMonitor({ projectId, initial }: { projectId: string; initial: RunStatusView }) {
  const router = useRouter();
  const [data, setData] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [polling, setPolling] = useState(ACTIVE.has(initial.run.status));
  const wasActive = useRef(ACTIVE.has(initial.run.status));
  const runId = initial.run.id;

  useEffect(() => {
    if (!polling) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const res = await fetch(`/api/runs/${runId}`, { cache: "no-store" });
        const parsed = runStatusSchema.safeParse(await res.json());
        if (parsed.success && !stopped) {
          setData(parsed.data);
          if (!ACTIVE.has(parsed.data.run.status)) {
            setPolling(false);
            if (wasActive.current) router.refresh();
            wasActive.current = false;
            return;
          }
        }
      } catch {
        // Keep polling; a dev-server restart should not stop the page.
      }
      if (!stopped) timer = setTimeout(poll, POLL_MS);
    };
    timer = setTimeout(poll, POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [polling, runId, router]);

  const act = async (path: "cancel" | "resume") => {
    setBusy(true);
    setError(null);
    const res = await callApi(`/api/runs/${runId}/${path}`);
    setBusy(false);
    if (!res.ok) return setError(res.error);
    setData((d) => ({
      ...d,
      run: { ...d.run, status: path === "cancel" ? "cancelled" : "queued", error: null },
    }));
    if (path === "resume") {
      wasActive.current = true;
      setPolling(true);
    }
    router.refresh();
  };

  const { run } = data;
  const view = describeProgress(data.job?.progress ?? null);
  const active = ACTIVE.has(run.status);
  const label = new Map(data.models.map((m) => [m.modelId, m]));
  const errors = data.summary.reduce((s, m) => s + m.error, 0);
  return (
    <div className="space-y-6">
      <div className="space-y-3 rounded-xl p-4 ring-1 ring-foreground/10" aria-live="polite">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <RunStatus status={run.status} />
            {run.status === "running" ? (
              <span className="text-sm text-muted-foreground">{view.label}</span>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {active ? (
              <Button variant="outline" disabled={busy} onClick={() => act("cancel")}>
                Pause
              </Button>
            ) : null}
            {run.status === "cancelled" || run.status === "failed" ? (
              <Button disabled={busy} onClick={() => act("resume")}>
                Resume
              </Button>
            ) : null}
            {run.status === "done" ? (
              <Link
                href={`/projects/${projectId}/runs/${runId}/report`}
                className={buttonVariants()}
              >
                Open the report
              </Link>
            ) : null}
          </div>
        </div>
        {active ? (
          <>
            <Progress
              value={view.fraction === null ? null : Math.round(view.fraction * 100)}
              aria-label="Run progress"
            />
            {view.detail ? (
              <p className="text-xs text-muted-foreground tabular-nums">{view.detail}</p>
            ) : null}
            {run.status === "queued" ? (
              <p className="text-sm text-muted-foreground">
                Waiting for the worker. Is `pnpm worker` running?
              </p>
            ) : null}
          </>
        ) : null}
        {run.status === "cancelled" ? (
          <p className="text-sm text-muted-foreground">
            Paused. Finished calls are kept; Resume only sends what is left.
          </p>
        ) : null}
        {run.error ? (
          <p role="alert" className="text-sm text-fail">
            {run.error}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="text-sm text-fail">
            {error}
          </p>
        ) : null}
      </div>

      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Model</TableHead>
              <TableHead className="text-right">Done</TableHead>
              <TableHead className="text-right">Skipped</TableHead>
              <TableHead className="text-right">Errors</TableHead>
              <TableHead className="text-right">Cost so far</TableHead>
              <TableHead className="text-right">p50 / p95</TableHead>
              <TableHead className="text-right">Params dropped</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.summary.map((m) => (
              <TableRow key={m.modelId}>
                <TableCell>
                  <span className="font-medium">{label.get(m.modelId)?.label ?? m.modelId}</span>
                  {label.get(m.modelId)?.role === "incumbent" ? (
                    <span className="ml-2 text-xs text-muted-foreground">current model</span>
                  ) : null}
                </TableCell>
                <TableCell className="text-right tabular-nums">{m.ok}</TableCell>
                <TableCell className="text-right tabular-nums">{m.skipped}</TableCell>
                <TableCell className={`text-right tabular-nums ${m.error > 0 ? "text-fail" : ""}`}>
                  {m.error}
                  {m.error > 0 ? (
                    <span className="block text-xs">
                      {Object.entries(m.errorsByKind)
                        .map(([k, n]) => `${k} ${n ?? 0}`)
                        .join(", ")}
                    </span>
                  ) : null}
                </TableCell>
                <TableCell className="text-right tabular-nums">{usd(m.costUsd)}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {ms(m.totalMs.p50)} / {ms(m.totalMs.p95)}
                </TableCell>
                <TableCell className="text-right tabular-nums">{m.notComparable}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {errors > 0 && !active ? (
        <p className="text-sm text-muted-foreground">
          Calls that errored are retried when you resume or re-run; they are left out of scoring.
        </p>
      ) : null}
    </div>
  );
}
