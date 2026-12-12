import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { PageSkeleton } from "@/components/app/page";
import { getProjectOverview } from "@/db/pipeline";
import { pageDb } from "@/lib/pageData";
import { nextStepHref } from "@/lib/steps";

async function Redirect({ params }: { params: Promise<{ id: string }> }): Promise<never> {
  const { id } = await params;
  const overview = getProjectOverview(await pageDb(), id);
  if (!overview) notFound();
  redirect(nextStepHref(overview));
}

/** Opens the first step that still needs doing. */
export default function ProjectPage({ params }: PageProps<"/projects/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Redirect params={params} />
    </Suspense>
  );
}
