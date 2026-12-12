"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { callApi } from "@/lib/clientApi";
import { usd } from "@/lib/format";
import { QualityBarSlider } from "./quality-bar-slider";

export type RunModelOption = {
  id: string;
  label: string;
  inputPricePerMTok: number | null;
  outputPricePerMTok: number | null;
  /** Estimated replay cost over the eval set; null when the price is unknown. */
  estimateUsd: number | null;
  calls: number;
};

const created = z.object({ runId: z.string() });

const estimateText = (x: number | null) =>
  x === null ? "cost unknown" : x > 0 && x < 0.005 ? "< $0.01" : `≈ ${usd(x)}`;

export function NewRunForm({
  projectId,
  incumbent,
  candidates,
  defaultBar,
  budgetUsd,
  judgeModel,
}: {
  projectId: string;
  incumbent: RunModelOption;
  candidates: RunModelOption[];
  defaultBar: number;
  budgetUsd: number;
  judgeModel: string;
}) {
  const router = useRouter();
  const [picked, setPicked] = useState<Set<string>>(() => new Set(candidates.map((c) => c.id)));
  const [rerun, setRerun] = useState(true);
  const [bar, setBar] = useState(defaultBar);
  const [accept, setAccept] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const chosen = candidates.filter((c) => picked.has(c.id));
  const models = rerun ? [incumbent, ...chosen] : chosen;
  const total = models.reduce((s, m) => s + (m.estimateUsd ?? 0), 0);
  const unpriced = models.filter((m) => m.estimateUsd === null);
  const overBudget = total > budgetUsd;
  const price = (m: RunModelOption) =>
    m.inputPricePerMTok === null || m.outputPricePerMTok === null
      ? "price unknown"
      : `$${m.inputPricePerMTok} in / $${m.outputPricePerMTok} out per 1M tokens`;

  return (
    <form
      className="space-y-6"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        const res = await callApi(`/api/projects/${projectId}/runs`, {
          body: {
            candidates: [...picked],
            qualityBar: bar,
            rerunIncumbent: rerun,
            confirm: accept,
          },
        });
        const ok = res.ok ? created.safeParse(res.data) : null;
        if (!ok?.success) {
          setBusy(false);
          setError(res.ok ? "Unexpected response" : res.error);
          return;
        }
        router.push(`/projects/${projectId}/runs/${ok.data.runId}`);
      }}
    >
      <fieldset className="space-y-2">
        <legend className="mb-2 text-sm font-medium">Candidate models</legend>
        <div className="flex gap-2 text-xs">
          <button
            type="button"
            className="underline"
            onClick={() => setPicked(new Set(candidates.map((c) => c.id)))}
          >
            Select all
          </button>
          <button type="button" className="underline" onClick={() => setPicked(new Set())}>
            Select none
          </button>
        </div>
        <ul className="divide-y rounded-xl ring-1 ring-foreground/10">
          {candidates.map((c) => (
            <li key={c.id}>
              <label className="flex cursor-pointer flex-wrap items-center gap-3 px-4 py-3">
                <input
                  type="checkbox"
                  className="size-4 accent-primary"
                  checked={picked.has(c.id)}
                  onChange={(e) => {
                    const next = new Set(picked);
                    if (e.target.checked) next.add(c.id);
                    else next.delete(c.id);
                    setPicked(next);
                  }}
                />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{c.label}</span>
                  <span className="block font-mono text-xs text-muted-foreground">{c.id}</span>
                </span>
                <span className="text-right text-sm">
                  <span className="block tabular-nums">{estimateText(c.estimateUsd)}</span>
                  <span className="block text-xs text-muted-foreground">{price(c)}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>

      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-0.5 size-4 accent-primary"
          checked={rerun}
          onChange={(e) => setRerun(e.target.checked)}
        />
        <span>
          Also re-run the current model ({incumbent.label}), {estimateText(incumbent.estimateUsd)}
          <span className="block text-muted-foreground">
            Gives a fair latency and cost comparison under the same conditions. Quality is always
            judged against your logged answers.
          </span>
        </span>
      </label>

      <div className="max-w-md">
        <QualityBarSlider value={bar} onChange={setBar} />
      </div>

      <div className="space-y-2 rounded-xl bg-muted p-4 text-sm" aria-live="polite">
        <p>
          Estimated replay cost: <strong className="tabular-nums">{usd(total)}</strong> for{" "}
          {models.length} model{models.length === 1 ? "" : "s"}, plus judge calls ({judgeModel}).
        </p>
        {unpriced.length > 0 ? (
          <p>No price for {unpriced.map((m) => m.label).join(", ")}; not included above.</p>
        ) : null}
        {overBudget ? (
          <label className="flex items-start gap-2 font-medium">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-primary"
              checked={accept}
              onChange={(e) => setAccept(e.target.checked)}
            />
            This is above the {usd(budgetUsd)} budget (RUN_BUDGET_USD). Run it anyway.
          </label>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={busy || picked.size === 0 || (overBudget && !accept)}>
          {busy ? "Starting…" : "Start run"}
        </Button>
        {picked.size === 0 ? (
          <span className="text-sm text-muted-foreground">Pick at least one candidate.</span>
        ) : null}
        {error ? (
          <p role="alert" className="text-sm text-fail">
            {error}
          </p>
        ) : null}
      </div>
    </form>
  );
}
