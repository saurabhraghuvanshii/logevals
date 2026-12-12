"use client";

import { Button } from "@/components/ui/button";

export default function RootError({ error, retry }: { error: unknown; retry: () => void }) {
  const message = error instanceof Error ? error.message : "Unknown error";
  return (
    <main role="alert" className="mx-auto w-full max-w-3xl space-y-3 px-4 py-16">
      <h1 className="text-xl font-semibold">Something went wrong</h1>
      <p className="text-sm text-muted-foreground">{message}</p>
      <Button variant="outline" onClick={() => retry()}>
        Try again
      </Button>
    </main>
  );
}
