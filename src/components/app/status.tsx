import { CircleAlert, CircleCheck, CircleDashed, CircleMinus, LoaderCircle } from "lucide-react";
import type { StepState } from "@/db/pipeline";
import type { Verdict } from "@/core/score/types";
import { cn } from "@/lib/utils";

/** Every status shows an icon and a word, so colour is never the only signal. */
const STEP: Record<StepState, { label: string; icon: typeof CircleCheck; className: string }> = {
  done: { label: "Done", icon: CircleCheck, className: "text-pass" },
  running: { label: "Running", icon: LoaderCircle, className: "text-foreground" },
  failed: { label: "Failed", icon: CircleAlert, className: "text-fail" },
  todo: { label: "To do", icon: CircleDashed, className: "text-muted-foreground" },
};

export function StepIcon({ state, className }: { state: StepState; className?: string }) {
  const s = STEP[state];
  const Icon = s.icon;
  return (
    <Icon
      aria-label={s.label}
      className={cn(
        "size-4 shrink-0",
        s.className,
        state === "running" && "animate-spin",
        className,
      )}
    />
  );
}

export function StatusText({ state, label }: { state: StepState; label?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1 text-sm", STEP[state].className)}>
      <StepIcon state={state} />
      {label ?? STEP[state].label}
    </span>
  );
}

const RUN_STATE = {
  queued: "running",
  running: "running",
  done: "done",
  failed: "failed",
  cancelled: "todo",
} as const satisfies Record<string, StepState>;

const RUN_LABEL: Record<keyof typeof RUN_STATE, string> = {
  queued: "Queued",
  running: "Running",
  done: "Finished",
  failed: "Failed",
  cancelled: "Paused",
};

export function RunStatus({ status }: { status: keyof typeof RUN_STATE }) {
  return <StatusText state={RUN_STATE[status]} label={RUN_LABEL[status]} />;
}

const VERDICT: Record<Verdict, { icon: typeof CircleCheck; className: string; label: string }> = {
  better: { icon: CircleCheck, className: "text-pass", label: "Better" },
  equal: { icon: CircleMinus, className: "text-foreground", label: "Equal" },
  worse: { icon: CircleAlert, className: "text-fail", label: "Worse" },
};

export function VerdictLabel({ verdict }: { verdict: Verdict | null }) {
  if (!verdict) return <span className="text-sm text-muted-foreground">Not scored</span>;
  const v = VERDICT[verdict];
  const Icon = v.icon;
  return (
    <span className={cn("inline-flex items-center gap-1 text-sm font-medium", v.className)}>
      <Icon aria-hidden className="size-4" />
      {v.label}
    </span>
  );
}

/** Pass/fail with a symbol and a word. */
export function PassFail({ passed, label }: { passed: boolean; label?: string }) {
  const Icon = passed ? CircleCheck : CircleAlert;
  return (
    <span
      className={cn("inline-flex items-center gap-1 text-sm", passed ? "text-pass" : "text-fail")}
    >
      <Icon aria-hidden className="size-4" />
      {label ?? (passed ? "Pass" : "Fail")}
    </span>
  );
}
