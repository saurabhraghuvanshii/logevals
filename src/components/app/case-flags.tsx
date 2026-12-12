"use client";

import { Pin, PinOff } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { callApi } from "@/lib/clientApi";

/** Pin (kept on re-sampling) or exclude (never sampled again) one eval case. */
export function CaseFlags({
  projectId,
  caseId,
  pinned,
  excluded,
}: {
  projectId: string;
  caseId: string;
  pinned: boolean;
  excluded: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = async (flags: { pinned?: boolean; excluded?: boolean }) => {
    setBusy(true);
    setError(null);
    const res = await callApi(`/api/projects/${projectId}/eval-set/cases/${caseId}`, {
      method: "PATCH",
      body: flags,
    });
    setBusy(false);
    if (!res.ok) setError(res.error);
    else router.refresh();
  };
  return (
    <div className="flex items-center justify-end gap-1">
      <Button
        size="sm"
        variant={pinned ? "secondary" : "ghost"}
        aria-pressed={pinned}
        disabled={busy}
        onClick={() => set({ pinned: !pinned })}
      >
        {pinned ? <PinOff aria-hidden /> : <Pin aria-hidden />}
        {pinned ? "Unpin" : "Pin"}
      </Button>
      <Button
        size="sm"
        variant={excluded ? "secondary" : "ghost"}
        aria-pressed={excluded}
        disabled={busy}
        onClick={() => set({ excluded: !excluded })}
      >
        {excluded ? "Include" : "Exclude"}
      </Button>
      {error ? (
        <span role="alert" className="text-xs text-fail">
          {error}
        </span>
      ) : null}
    </div>
  );
}
