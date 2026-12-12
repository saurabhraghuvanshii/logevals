import Link from "next/link";
import { Suspense } from "react";
import { CreateProjectForm } from "@/components/app/create-project-form";
import { EmptyState, PageSkeleton } from "@/components/app/page";
import { listProjectSummaries } from "@/db/pipeline";
import { dateTime, plural } from "@/lib/format";
import { pageDb } from "@/lib/pageData";

async function ProjectList() {
  const projects = listProjectSummaries(await pageDb());
  if (projects.length === 0) {
    return (
      <EmptyState title="No projects yet">
        Create one above, then upload a JSONL file of your production LLM logs.
      </EmptyState>
    );
  }
  return (
    <ul className="divide-y rounded-xl ring-1 ring-foreground/10">
      {projects.map((p) => (
        <li key={p.id}>
          <Link
            href={`/projects/${p.id}`}
            className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-3 hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
          >
            <span className="font-medium">{p.name}</span>
            <span className="text-sm text-muted-foreground">
              {plural(p.records, "record")} · {plural(p.runs, "run")} · created{" "}
              {dateTime(p.createdAt)}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-8 px-4 py-12">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">Logs to evals</h1>
        <p className="text-muted-foreground">
          Upload production LLM logs. We split them into tasks, build an eval set, test cheaper
          models against your current one, and show the cheapest model that keeps quality for each
          task.
        </p>
      </header>
      <section className="space-y-3" aria-labelledby="new-project">
        <h2 id="new-project" className="font-medium">
          New project
        </h2>
        <CreateProjectForm />
      </section>
      <section className="space-y-3" aria-labelledby="projects">
        <h2 id="projects" className="font-medium">
          Projects
        </h2>
        <Suspense fallback={<PageSkeleton label="Loading projects" />}>
          <ProjectList />
        </Suspense>
      </section>
    </main>
  );
}
