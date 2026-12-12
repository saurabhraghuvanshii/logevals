import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ProjectNav } from "@/components/app/project-nav";
import { getProjectOverview } from "@/db/pipeline";
import { pageDb } from "@/lib/pageData";
import { navSteps } from "@/lib/steps";

async function Sidebar({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const overview = getProjectOverview(await pageDb(), id);
  if (!overview) notFound();
  return (
    <div className="space-y-3">
      <div className="px-3">
        <Link href="/" className="text-xs text-muted-foreground hover:underline">
          ← All projects
        </Link>
        <p className="truncate font-medium" title={overview.project.name}>
          {overview.project.name}
        </p>
      </div>
      <ProjectNav steps={navSteps(overview)} />
    </div>
  );
}

export default function ProjectLayout({ children, params }: LayoutProps<"/projects/[id]">) {
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-6 px-4 py-6 lg:flex-row print:block print:p-0">
      <aside className="lg:w-60 lg:shrink-0 print:hidden">
        <Suspense fallback={<div className="h-64 animate-pulse rounded-xl bg-muted" />}>
          <Sidebar params={params} />
        </Suspense>
      </aside>
      <main className="min-w-0 flex-1 space-y-6">{children}</main>
    </div>
  );
}
