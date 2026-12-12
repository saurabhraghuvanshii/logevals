"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { callApi } from "@/lib/clientApi";

type Cluster = { id: string; label: string; description: string };

export function RenameCluster({ projectId, cluster }: { projectId: string; cluster: Cluster }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState(cluster.label);
  const [description, setDescription] = useState(cluster.description);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="ghost" size="sm" />}>Rename</DialogTrigger>
      <DialogContent>
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            const res = await callApi(`/api/projects/${projectId}/clusters/${cluster.id}`, {
              method: "PATCH",
              body: { label, description },
            });
            setBusy(false);
            if (!res.ok) return setError(res.error);
            setOpen(false);
            router.refresh();
          }}
        >
          <DialogHeader>
            <DialogTitle>Rename task</DialogTitle>
            <DialogDescription>
              The name shows in the report and the routing exports.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <label htmlFor={`label-${cluster.id}`} className="text-sm font-medium">
              Name
            </label>
            <Input
              id={`label-${cluster.id}`}
              value={label}
              maxLength={60}
              required
              onChange={(e) => setLabel(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor={`desc-${cluster.id}`} className="text-sm font-medium">
              Description
            </label>
            <Input
              id={`desc-${cluster.id}`}
              value={description}
              maxLength={300}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          {error ? (
            <p role="alert" className="text-sm text-fail">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="submit" disabled={busy || label.trim() === ""}>
              {busy ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function MergeCluster({
  projectId,
  cluster,
  others,
}: {
  projectId: string;
  cluster: Cluster;
  others: Cluster[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState(others[0]?.id ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (others.length === 0) return null;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="ghost" size="sm" />}>Merge…</DialogTrigger>
      <DialogContent>
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            const res = await callApi(`/api/projects/${projectId}/clusters/merge`, {
              body: { sourceId: cluster.id, targetId: target },
            });
            setBusy(false);
            if (!res.ok) return setError(res.error);
            setOpen(false);
            router.refresh();
          }}
        >
          <DialogHeader>
            <DialogTitle>Merge “{cluster.label}”</DialogTitle>
            <DialogDescription>
              Its requests and eval cases move into the task you pick, and this task is removed.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <label htmlFor={`merge-${cluster.id}`} className="text-sm font-medium">
              Merge into
            </label>
            <select
              id={`merge-${cluster.id}`}
              className="h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm"
              value={target}
              onChange={(e) => setTarget(e.target.value)}
            >
              {others.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          {error ? (
            <p role="alert" className="text-sm text-fail">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="submit" disabled={busy || !target}>
              {busy ? "Merging…" : "Merge"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
