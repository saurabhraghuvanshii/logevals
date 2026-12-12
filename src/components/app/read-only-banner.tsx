import { connection } from "next/server";
import { demoMode } from "@/lib/demoMode";

/** Shown on every page of a read-only demo deployment. Reads the setting per request. */
export async function ReadOnlyBanner() {
  await connection();
  if (!demoMode().readOnly) return null;
  return (
    <p
      role="status"
      className="border-b bg-muted px-4 py-2 text-center text-sm text-muted-foreground print:hidden"
    >
      Read-only demo on synthetic logs. Uploads, runs and edits are turned off; run the project
      locally to try it on your own logs.
    </p>
  );
}
