"use client";

import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { callApi } from "@/lib/clientApi";

/** Calls an API route, then goes to `then` (or refreshes the page). Shows the server's error. */
export function ActionButton({
  url,
  method = "POST",
  body,
  then,
  children,
  pendingLabel = "Working…",
  variant = "default",
  confirm,
}: {
  url: string;
  method?: "POST" | "PATCH" | "DELETE";
  body?: unknown;
  then?: string;
  children: ReactNode;
  pendingLabel?: string;
  variant?: "default" | "outline" | "secondary" | "destructive" | "ghost";
  /** Asks before acting, for anything that throws work away. */
  confirm?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button
        variant={variant}
        disabled={busy}
        onClick={async () => {
          if (confirm && !window.confirm(confirm)) return;
          setBusy(true);
          setError(null);
          const res = await callApi(url, { method, ...(body === undefined ? {} : { body }) });
          setBusy(false);
          if (!res.ok) {
            setError(res.error);
            return;
          }
          if (then) router.push(then);
          else router.refresh();
        }}
      >
        {busy ? pendingLabel : children}
      </Button>
      {error ? (
        <span role="alert" className="text-sm text-fail">
          {error}
        </span>
      ) : null}
    </span>
  );
}
