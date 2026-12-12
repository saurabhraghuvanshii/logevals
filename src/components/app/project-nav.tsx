"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { NavStep } from "@/lib/steps";
import { cn } from "@/lib/utils";
import { StepIcon } from "./status";

/** Pipeline steps with their status; a column on desktop, a scrolling row on tablet. */
export function ProjectNav({ steps }: { steps: NavStep[] }) {
  const pathname = usePathname();
  const active = (s: NavStep) =>
    s.key === "run"
      ? /\/runs\/(new|[^/]+)$/.test(pathname)
      : s.key === "report"
        ? /\/runs\/[^/]+\/(report|cases)/.test(pathname)
        : pathname.endsWith(`/${s.key}`);
  return (
    <nav aria-label="Pipeline steps">
      <ol className="flex gap-1 overflow-x-auto lg:flex-col">
        {steps.map((s, i) => (
          <li key={s.key} className="shrink-0">
            <Link
              href={s.href}
              aria-current={active(s) ? "page" : undefined}
              className={cn(
                "flex items-start gap-2 rounded-lg px-3 py-2 text-sm hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                active(s) && "bg-muted font-medium",
              )}
            >
              <StepIcon state={s.state} className="mt-0.5" />
              <span className="flex flex-col">
                <span>
                  {i + 1}. {s.label}
                </span>
                <span className="text-xs font-normal text-muted-foreground">{s.hint}</span>
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </nav>
  );
}
