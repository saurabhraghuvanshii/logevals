"use client";

import { useState } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { callApi } from "@/lib/clientApi";

const shared = z.object({ path: z.string() });

/** Makes the read-only share link (aggregates and task names only) and copies it. */
export function ShareLink({ runId, initialPath }: { runId: string; initialPath: string | null }) {
  const [path, setPath] = useState(initialPath);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const url = path ? `${typeof window === "undefined" ? "" : window.location.origin}${path}` : null;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {url ? (
          <>
            <input
              readOnly
              aria-label="Share link"
              value={url}
              className="h-8 min-w-0 flex-1 rounded-lg border border-input bg-muted px-2 font-mono text-xs"
              onFocus={(e) => e.target.select()}
            />
            <Button
              variant="outline"
              onClick={async () => {
                await navigator.clipboard.writeText(url).catch(() => undefined);
                setCopied(true);
              }}
            >
              {copied ? "Copied" : "Copy"}
            </Button>
            <Button
              variant="ghost"
              onClick={async () => {
                const res = await callApi(`/api/runs/${runId}/share`, { method: "DELETE" });
                if (!res.ok) return setError(res.error);
                setPath(null);
                setCopied(false);
              }}
            >
              Turn off
            </Button>
          </>
        ) : (
          <Button
            variant="outline"
            onClick={async () => {
              const res = await callApi(`/api/runs/${runId}/share`);
              const ok = res.ok ? shared.safeParse(res.data) : null;
              if (!ok?.success) return setError(res.ok ? "Unexpected response" : res.error);
              setPath(ok.data.path);
            }}
          >
            Create share link
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        Anyone with the link sees this report: numbers and task names only, never prompts or
        answers.
      </p>
      {error ? (
        <p role="alert" className="text-sm text-fail">
          {error}
        </p>
      ) : null}
    </div>
  );
}
