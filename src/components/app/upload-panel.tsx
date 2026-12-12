"use client";

import { FileUp } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { callApi } from "@/lib/clientApi";
import { cn } from "@/lib/utils";
import { JobProgress } from "./job-progress";

const accepted = z.object({ jobId: z.string() });

/** Sends the file as the raw request body (the route streams it to disk) with upload progress. */
function uploadFile(url: string, file: File, onProgress: (f: number) => void) {
  return new Promise<{ status: number; body: unknown }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.setRequestHeader("content-type", "application/x-ndjson");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      let body: unknown = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        body = null;
      }
      resolve({ status: xhr.status, body });
    };
    xhr.onerror = () => reject(new Error("Upload failed: network error"));
    xhr.send(file);
  });
}

export function UploadPanel({
  projectId,
  redact: initialRedact,
  activeJobId,
}: {
  projectId: string;
  redact: boolean;
  activeJobId: string | null;
}) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [redact, setRedact] = useState(initialRedact);
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [sent, setSent] = useState<number | null>(null);
  const [jobId, setJobId] = useState<string | null>(activeJobId);
  const [error, setError] = useState<string | null>(null);
  const busy = sent !== null;

  const pick = (f: File | undefined) => {
    setError(null);
    if (!f) return;
    if (!/\.(jsonl|ndjson|json)$/i.test(f.name)) {
      setError("Pick a .jsonl file: one JSON object per line.");
      return;
    }
    setFile(f);
  };

  const start = async () => {
    if (!file) return;
    setError(null);
    setSent(0);
    try {
      const res = await uploadFile(`/api/projects/${projectId}/logs`, file, setSent);
      const ok = accepted.safeParse(res.body);
      if (res.status !== 202 || !ok.success) {
        const msg = z.object({ error: z.string() }).safeParse(res.body);
        throw new Error(msg.success ? msg.data.error : `Upload failed (HTTP ${res.status})`);
      }
      setJobId(ok.data.jobId);
      setFile(null);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setSent(null);
    }
  };

  return (
    <div className="space-y-4">
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-0.5 size-4 accent-primary"
          checked={redact}
          disabled={busy}
          onChange={async (e) => {
            const next = e.target.checked;
            setRedact(next);
            const res = await callApi(`/api/projects/${projectId}`, {
              method: "PATCH",
              body: { redact: next },
            });
            if (!res.ok) {
              setRedact(!next);
              setError(res.error);
            }
          }}
        />
        <span>
          Redact personal data on upload
          <span className="block text-muted-foreground">
            Masks emails, phone numbers and long digit runs before anything is stored. Applies to
            the next upload.
          </span>
        </span>
      </label>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          pick(e.dataTransfer.files[0]);
        }}
        className={cn(
          "flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed p-8 text-center transition-colors",
          dragging ? "border-primary bg-muted" : "border-border",
        )}
      >
        <FileUp aria-hidden className="size-8 text-muted-foreground" />
        <p className="text-sm">
          {file ? (
            <>
              <span className="font-medium">{file.name}</span> ·{" "}
              {(file.size / 1_000_000).toFixed(1)} MB
            </>
          ) : (
            "Drop a JSONL log file here"
          )}
        </p>
        <input
          ref={input}
          id="log-file"
          type="file"
          accept=".jsonl,.ndjson,.json,application/x-ndjson"
          className="sr-only"
          onChange={(e) => pick(e.target.files?.[0])}
        />
        <div className="flex gap-2">
          <Button variant="outline" disabled={busy} onClick={() => input.current?.click()}>
            Choose file
          </Button>
          <Button disabled={!file || busy} onClick={start}>
            {busy ? "Uploading…" : "Upload"}
          </Button>
        </div>
        {sent !== null ? (
          <div className="w-full max-w-sm">
            <Progress value={Math.round(sent * 100)} aria-label="Upload progress" />
          </div>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="text-sm text-fail">
          {error}
        </p>
      ) : null}
      {jobId ? <JobProgress key={jobId} jobId={jobId} title="Reading the log file" /> : null}
    </div>
  );
}
