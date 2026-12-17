"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { FilterChips } from "@/components/ui/filter-chips";
import { PageHeader } from "@/components/ui/page-header";
import { StatusTag } from "@/components/ui/status-tag";
import { NoteLink } from "@/components/vault/note-store";
import { PlanDue } from "@/components/vault/plan-due";
import { LEDGER_UNREAD } from "@/components/vault/plans-panel";
import { useWorkspacePlans } from "@/hooks/use-plans";
import { authorName, threadPlace } from "@/lib/comments/threads";
import type { WorkspacePlan } from "@/lib/plans/client";
import { dueState, groupByDue, ownedBy, type DueState, type OwnerFilter } from "@/lib/plans/due";

const GROUP: Record<DueState, string> = { late: "Late", soon: "Next 7 days", later: "Later", undated: "No date", done: "Done" };

/** Everything planned in the active workspace, the most pressing first (WP-1.7). */
export function DueView() {
  const { plans, handles, me, today, state, ledgerRead, reload } = useWorkspacePlans();
  const [filter, setFilter] = useState<OwnerFilter>("all");
  const kept = plans.filter((p) => !p.detached);
  const groups = groupByDue(ownedBy(kept, filter, me), today);
  // What is left to do, per filter.
  const count = (of: OwnerFilter) => ownedBy(kept, of, me).filter((p) => dueState(p, today) !== "done").length;

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-5 px-4 py-8" data-testid="due-view">
        <PageHeader title="Due" description="Every note's owners and due dates in this workspace. A heading is done once its Built or Verified status is on Stellar." />
        {state === "failed" ? (
          <div className="grid justify-items-start gap-2">
            <p className="text-muted-foreground text-base">Due dates couldn&apos;t be loaded.</p>
            <Button type="button" size="sm" variant="outline" onClick={() => void reload()}>
              Try again
            </Button>
          </div>
        ) : state === "loading" ? (
          <p className="text-muted-foreground text-base">Loading…</p>
        ) : (
          <>
            {!ledgerRead ? <p className="text-warning text-sm">{LEDGER_UNREAD}</p> : null}
            {kept.length > 0 ? (
              <FilterChips
                label="Whose"
                value={filter}
                onValueChange={setFilter}
                options={[
                  { value: "all", label: `Everyone ${count("all")}` },
                  { value: "mine", label: `Mine ${count("mine")}` },
                  { value: "nobody", label: `No owner ${count("nobody")}` },
                ]}
              />
            ) : null}
            {kept.length > 0 && groups.length === 0 ? (
              <p className="text-muted-foreground text-base">{filter === "mine" ? "Nothing is yours." : "Everything has an owner."}</p>
            ) : groups.length === 0 ? (
              <p className="text-muted-foreground text-base" data-testid="due-empty">
                Nothing is planned yet. Open a note and set an owner or a due date under Owners &amp; dates.
              </p>
            ) : (
              groups.map((group) => (
                <section key={group.state} className="grid gap-2" data-testid={`due-${group.state}`}>
                  <h2 className="flex items-center gap-2 text-lg font-medium">
                    {GROUP[group.state]}
                    <span className="text-label text-sm font-normal tabular-nums">{group.plans.length}</span>
                  </h2>
                  <ul className="glass divide-glass-lo divide-y rounded-2xl">
                    {group.plans.map((plan) => (
                      <DueRow key={plan.id} plan={plan} today={today} handles={handles} />
                    ))}
                  </ul>
                </section>
              ))
            )}
          </>
        )}
      </div>
    </div>
  );
}

function DueRow({ plan, today, handles }: { plan: WorkspacePlan; today: string; handles: ReadonlyMap<string, string> }) {
  return (
    <li data-testid="due-row">
      <NoteLink noteId={plan.docId} className="hover:bg-glass flex items-center justify-between gap-3 px-4 py-3 transition-colors focus-visible:focus-ring">
        <span className="min-w-0">
          <span className="text-foreground block truncate text-base">{threadPlace(plan)}</span>
          <span className="text-muted-foreground block truncate text-sm">
            {plan.docTitle} · {plan.ownerId ? authorName(plan.ownerId, handles) : "No owner"}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-2">
          {plan.status === "Building" ? <StatusTag tone="info">Building</StatusTag> : null}
          <PlanDue plan={plan} today={today} />
        </span>
      </NoteLink>
    </li>
  );
}
