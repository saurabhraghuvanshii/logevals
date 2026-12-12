"use client";

import { Button } from "@/components/ui/button";

export default function ProjectError({ error, retry }: { error: unknown; retry: () => void }) {
  const message = error instanceof Error ? error.message : "Unknown error";
  return (
    <div role="alert" className="space-y-3 rounded-xl p-6 ring-1 ring-fail/40">
      <h1 className="font-medium">This page failed to load</h1>
      <p className="text-sm text-muted-foreground">{message}</p>
      <Button variant="outline" onClick={() => retry()}>
        Try again
      </Button>
    </div>
  );
}
