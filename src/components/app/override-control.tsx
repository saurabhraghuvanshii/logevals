"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { VERDICTS, type Verdict } from "@/core/score/types";
import { callApi } from "@/lib/clientApi";

const LABEL: Record<Verdict, string> = {
  better: "Candidate is better",
  equal: "About the same",
  worse: "Candidate is worse",
};

/** A reviewer's verdict for one case. It replaces the judge's in every number; the judge's is kept. */
export function OverrideControl({
  scoreId,
  current,
  note: initialNote,
}: {
  scoreId: number;
  current: Verdict | null;
  note: string | null;
}) {
  const router = useRouter();
  const [verdict, setVerdict] = useState<Verdict | null>(current);
  const [note, setNote] = useState(initialNote ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const send = async (v: Verdict | null) => {
    setBusy(true);
    setError(null);
    setSaved(false);
    const res = await callApi(`/api/scores/${scoreId}`, {
      method: "PATCH",
      body:
        v === null
          ? { verdict: null }
          : { verdict: v, ...(note.trim() ? { note: note.trim() } : {}) },
    });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    if (v === null) {
      setVerdict(null);
      setNote("");
    }
    setSaved(true);
    router.refresh();
  };

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (verdict) void send(verdict);
      }}
    >
      <fieldset className="space-y-1.5">
        <legend className="mb-1 text-sm font-medium">Your verdict</legend>
        {VERDICTS.map((v) => (
          <label key={v} className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name={`override-${scoreId}`}
              value={v}
              className="size-4 accent-primary"
              checked={verdict === v}
              onChange={() => setVerdict(v)}
            />
            {LABEL[v]}
          </label>
        ))}
      </fieldset>
      <div className="space-y-1">
        <label htmlFor={`note-${scoreId}`} className="text-sm font-medium">
          Note (optional)
        </label>
        <Input
          id={`note-${scoreId}`}
          value={note}
          maxLength={500}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Why the judge got it wrong"
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={busy || !verdict}>
          Save override
        </Button>
        {current ? (
          <Button type="button" variant="ghost" disabled={busy} onClick={() => send(null)}>
            Clear override
          </Button>
        ) : null}
        <span aria-live="polite" className="text-sm text-muted-foreground">
          {saved ? "Saved. The report uses your verdict." : ""}
        </span>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-fail">
          {error}
        </p>
      ) : null}
    </form>
  );
}
