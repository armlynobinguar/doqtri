import { isDone, type NodePlan } from "@/lib/plans/progress";
import type { NodeStatus } from "@/lib/stellar/types";

/**
 * What is late and what is next (WP-1.7). Pure. A due date is a day in the
 * reader's own calendar: something due today is not late until tomorrow,
 * wherever they are.
 */

export type PlannedNode = NodePlan & { status: NodeStatus | null };

export type DueState = "late" | "soon" | "later" | "undated" | "done";

/** Due within this many days counts as soon. */
const SOON_DAYS = 7;

/** A moment's day where the reader is, as YYYY-MM-DD. */
export function dayOf(moment: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${moment.getFullYear()}-${two(moment.getMonth() + 1)}-${two(moment.getDate())}`;
}

/** Whole days from one day to another; UTC, so no daylight saving in between. */
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

export function dueState(plan: Pick<PlannedNode, "dueOn" | "status">, today: string): DueState {
  if (isDone(plan.status)) return "done";
  if (plan.dueOn === null) return "undated";
  const days = daysBetween(today, plan.dueOn);
  return days < 0 ? "late" : days <= SOON_DAYS ? "soon" : "later";
}

/** "Dec 20", with the year when it isn't this one. */
export function dayLabel(day: string, today: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
    ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }),
  });
}

/** "3 days late", "today", "tomorrow", or the day. */
export function dueLabel(dueOn: string, today: string): string {
  const days = daysBetween(today, dueOn);
  if (days < 0) return `${-days} ${days === -1 ? "day" : "days"} late`;
  return days === 0 ? "today" : days === 1 ? "tomorrow" : dayLabel(dueOn, today);
}

/** Whose plans a list shows: everyone's, the reader's own, or those nobody has taken. */
export type OwnerFilter = "all" | "mine" | "nobody";

export function ownedBy<T extends PlannedNode>(plans: readonly T[], filter: OwnerFilter, me: string | null): T[] {
  return plans.filter((p) => filter === "all" || (filter === "mine" ? p.ownerId !== null && p.ownerId === me : p.ownerId === null));
}

const ORDER: DueState[] = ["late", "soon", "later", "undated", "done"];

/** Most pressing first: late, then by date, undated after them, done last (latest date first). */
export function byUrgency<T extends PlannedNode>(plans: readonly T[], today: string): T[] {
  const date = (p: T) => p.dueOn ?? "9999";
  return [...plans].sort((a, b) => {
    const [x, y] = [dueState(a, today), dueState(b, today)];
    if (x !== y) return ORDER.indexOf(x) - ORDER.indexOf(y);
    return (x === "done" ? date(b).localeCompare(date(a)) : date(a).localeCompare(date(b))) || a.nodeLabel.localeCompare(b.nodeLabel);
  });
}

/** The plans in each state that has any, in order of urgency. */
export function groupByDue<T extends PlannedNode>(plans: readonly T[], today: string): { state: DueState; plans: T[] }[] {
  const sorted = byUrgency(plans, today);
  return ORDER.map((state) => ({ state, plans: sorted.filter((p) => dueState(p, today) === state) })).filter((g) => g.plans.length > 0);
}
