"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { callApi } from "@/lib/clientApi";

const created = z.object({ project: z.object({ id: z.string() }) });

export function CreateProjectForm() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [redact, setRedact] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <form
      className="flex flex-col gap-3 rounded-xl p-4 ring-1 ring-foreground/10"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        const res = await callApi("/api/projects", { body: { name, redact } });
        const parsed = res.ok ? created.safeParse(res.data) : null;
        if (!parsed?.success) {
          setBusy(false);
          setError(res.ok ? "Unexpected response" : res.error);
          return;
        }
        router.push(`/projects/${parsed.data.project.id}/upload`);
      }}
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor="project-name" className="text-sm font-medium">
          Project name
        </label>
        <Input
          id="project-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Support bot, November traffic"
          required
          maxLength={120}
        />
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-0.5 size-4 accent-primary"
          checked={redact}
          onChange={(e) => setRedact(e.target.checked)}
        />
        <span>
          Mask emails, phone numbers and long digit runs when logs are uploaded
          <span className="block text-muted-foreground">
            You can change this on the upload page before uploading.
          </span>
        </span>
      </label>
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={busy || name.trim() === ""}>
          {busy ? "Creating…" : "Create project"}
        </Button>
        {error ? (
          <p role="alert" className="text-sm text-fail">
            {error}
          </p>
        ) : null}
      </div>
    </form>
  );
}
