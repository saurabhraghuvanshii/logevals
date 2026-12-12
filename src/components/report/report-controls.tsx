"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";
import { QualityBarSlider } from "@/components/app/quality-bar-slider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/**
 * Bar, strict mode and (when logs have no timestamps) monthly volume. Changes go
 * into the URL; the server recomputes the report from stored scores.
 */
export function ReportControls({
  bar,
  strict,
  marks,
  needsVolume,
  monthlyVolume,
}: {
  bar: number;
  strict: boolean;
  marks: readonly number[];
  needsVolume: boolean;
  monthlyVolume: number | null;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const [pending, startTransition] = useTransition();
  const [volume, setVolume] = useState(monthlyVolume ? String(monthlyVolume) : "");

  const update = (patch: Record<string, string | null>) => {
    const params = new URLSearchParams(search.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) params.delete(k);
      else params.set(k, v);
    }
    startTransition(() => router.replace(`${pathname}?${params.toString()}`, { scroll: false }));
  };

  return (
    <div className="grid gap-4 rounded-xl p-4 ring-1 ring-foreground/10 md:grid-cols-[1fr_auto] print:hidden">
      <QualityBarSlider value={bar} marks={marks} onCommit={(v) => update({ bar: v.toFixed(2) })} />
      <div className="flex flex-col justify-between gap-3">
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 size-4 accent-primary"
            checked={strict}
            onChange={(e) => update({ strict: e.target.checked ? "true" : "false" })}
          />
          <span>
            Strict mode
            <span className="block text-xs text-muted-foreground">
              The interval&apos;s low end must also clear the bar minus 5 points.
            </span>
          </span>
        </label>
        <p className="text-xs text-muted-foreground" aria-live="polite">
          {pending ? "Recomputing…" : "Recomputed from stored scores; nothing is re-run."}
        </p>
      </div>
      {needsVolume || monthlyVolume ? (
        <form
          className="flex flex-wrap items-end gap-2 md:col-span-2"
          onSubmit={(e) => {
            e.preventDefault();
            update({ monthlyVolume: volume.trim() === "" ? null : volume.trim() });
          }}
        >
          <div className="space-y-1">
            <label htmlFor="monthly-volume" className="text-sm font-medium">
              Requests per month
            </label>
            <Input
              id="monthly-volume"
              inputMode="numeric"
              pattern="[0-9]+"
              className="w-40"
              value={volume}
              onChange={(e) => setVolume(e.target.value)}
              placeholder="e.g. 2000000"
            />
          </div>
          <Button type="submit" variant="outline">
            Use this volume
          </Button>
          <p className="basis-full text-xs text-muted-foreground">
            The logs have no timestamps, so monthly volume cannot be measured. Enter it to see money
            numbers.
          </p>
        </form>
      ) : null}
    </div>
  );
}
