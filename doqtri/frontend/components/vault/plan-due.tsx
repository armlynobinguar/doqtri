import { StatusTag } from "@/components/ui/status-tag";
import { authorName } from "@/lib/comments/threads";
import { dueLabel, dueState, type DueState, type PlannedNode } from "@/lib/plans/due";
import { cn } from "@/lib/utils";

const TONE: Record<DueState, string> = {
  late: "text-destructive font-medium",
  soon: "text-warning",
  later: "text-muted-foreground",
  undated: "text-muted-foreground",
  done: "text-muted-foreground",
};

/** When a plan is due, or that it is done: "3 days late", "due tomorrow", a Built tag. */
export function PlanDue({ plan, today }: { plan: PlannedNode; today: string }) {
  const state = dueState(plan, today);
  if (state === "done") return <StatusTag tone="verified">{plan.status}</StatusTag>;
  if (plan.dueOn === null) return null;
  const label = dueLabel(plan.dueOn, today);
  return (
    <time dateTime={plan.dueOn} title={plan.dueOn} className={cn("shrink-0 text-xs", TONE[state])}>
      {state === "late" ? label : `due ${label}`}
    </time>
  );
}

/** Beside a mindmap node: whose it is and when it is due, in as little room as that takes. */
export function PlanChip({ plan, today, handles, onOpen }: { plan: PlannedNode; today: string; handles: ReadonlyMap<string, string>; onOpen: () => void }) {
  const owner = plan.ownerId ? authorName(plan.ownerId, handles) : null;
  const state = dueState(plan, today);
  const due = state === "done" ? "done" : plan.dueOn ? dueLabel(plan.dueOn, today) : null;
  const text = [owner, due].filter(Boolean).join(" · ");
  return (
    <button
      type="button"
      data-testid="plan-chip"
      title={text}
      aria-label={`Owner and due date of ${plan.nodeLabel}: ${text}`}
      onClick={onOpen}
      className={cn("hover:text-foreground min-w-0 max-w-28 truncate rounded-md px-1 py-0.5 text-xs transition-colors focus-visible:focus-ring pointer-coarse:py-1.5", TONE[state])}
    >
      {text}
    </button>
  );
}
