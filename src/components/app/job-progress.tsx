"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { Progress } from "@/components/ui/progress";
import { describeProgress } from "@/lib/progress";

export const POLL_MS = 2000;

const jobResponse = z.object({
  job: z.object({
    status: z.enum(["queued", "running", "done", "failed"]),
    progress: z.unknown(),
    error: z.string().nullable(),
  }),
});
type JobView = z.infer<typeof jobResponse>["job"];

/**
 * Polls `GET /api/jobs/:id` every 2 seconds and shows the stage and a bar.
 * When the job ends it refreshes the page's server data once.
 */
export function JobProgress({ jobId, title }: { jobId: string; title: string }) {
  const router = useRouter();
  const [job, setJob] = useState<JobView | null>(null);
  const [failedPolls, setFailedPolls] = useState(0);
  const refreshed = useRef(false);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const res = await fetch(`/api/jobs/${jobId}`, { cache: "no-store" });
        const parsed = jobResponse.safeParse(await res.json());
        if (!parsed.success) throw new Error("bad response");
        if (stopped) return;
        setJob(parsed.data.job);
        setFailedPolls(0);
        if (parsed.data.job.status === "done" || parsed.data.job.status === "failed") {
          if (!refreshed.current) {
            refreshed.current = true;
            router.refresh();
          }
          return;
        }
      } catch {
        if (!stopped) setFailedPolls((n) => n + 1);
      }
      if (!stopped) timer = setTimeout(poll, POLL_MS);
    };
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [jobId, router]);

  const view = describeProgress(job?.progress ?? null);
  const queued = job?.status === "queued";
  return (
    <div className="space-y-2 rounded-xl p-4 ring-1 ring-foreground/10" aria-live="polite">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
        <span className="font-medium">{title}</span>
        <span className="text-muted-foreground">
          {queued ? "Queued. Is the worker running? (pnpm worker)" : view.label}
        </span>
      </div>
      <Progress
        value={view.fraction === null ? null : Math.round(view.fraction * 100)}
        aria-label={`${title} progress`}
      />
      {view.detail ? (
        <p className="text-xs text-muted-foreground tabular-nums">{view.detail}</p>
      ) : null}
      {job?.status === "failed" ? (
        <p role="alert" className="text-sm text-fail">
          Failed: {job.error ?? "unknown error"}
        </p>
      ) : null}
      {failedPolls >= 3 ? (
        <p role="alert" className="text-sm text-fail">
          Lost contact with the server. Still retrying.
        </p>
      ) : null}
    </div>
  );
}
