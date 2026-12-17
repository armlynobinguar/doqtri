"use client";

import { useMemo, useState } from "react";
import { CalendarClockIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusTag } from "@/components/ui/status-tag";
import { PanelSection } from "@/components/vault/panel-section";
import { PlanDue } from "@/components/vault/plan-due";
import { PlanEditor } from "@/components/vault/plan-editor";
import type { Plans } from "@/hooks/use-plans";
import { authorName, threadPlace } from "@/lib/comments/threads";
import { headingsOf } from "@/lib/node-remap";
import { setNodePlan } from "@/lib/plans/client";
import { byUrgency, dueState, type PlannedNode } from "@/lib/plans/due";
import { cn } from "@/lib/utils";
import { roleAtLeast } from "@/lib/workspace-roles";
import { writeFailureMessage } from "@/lib/write-outcome";

/** Said wherever statuses are missing, since finished work then looks unfinished. */
export const LEDGER_UNREAD = "The ledger couldn't be read, so finished work may show as late.";

/**
 * Who owns what in a note, and by when (WP-1.7). `node` is the one being
 * set: picked here or from the mindmap above.
 */
export function PlansPanel({
  docId,
  title,
  markdown,
  plans,
  node,
  onNode,
}: {
  docId: string;
  title: string;
  markdown: string;
  plans: Plans;
  node: string;
  onNode: (nodeId: string) => void;
}) {
  const { handles, role, today, state, ledgerRead, reload } = plans;
  const headings = useMemo(() => headingsOf(title, markdown), [title, markdown]);
  const heading = headings.find((h) => h.id === node);
  // A heading picked and since deleted falls back to the whole note.
  const picked = heading ? { id: heading.id, label: heading.label } : { id: "root", label: "" };
  const current = plans.plans.find((p) => p.nodeId === picked.id && !p.detached);
  const mayEdit = roleAtLeast(role, "editor");
  const late = plans.plans.filter((p) => !p.detached && dueState(p, today) === "late").length;

  return (
    <PanelSection
      icon={<CalendarClockIcon />}
      title="Owners & dates"
      testId="plans-panel"
      action={late > 0 ? <StatusTag tone="danger">{late} late</StatusTag> : null}
    >
      {state === "failed" ? (
        <div className="grid justify-items-start gap-2">
          <p className="text-muted-foreground text-sm">Owners and due dates couldn&apos;t be loaded.</p>
          <Button type="button" size="xs" variant="outline" onClick={() => void reload()}>
            Try again
          </Button>
        </div>
      ) : state === "loading" ? (
        <p className="text-muted-foreground text-sm">Loading…</p>
      ) : (
        <>
          {mayEdit ? (
            <>
              <Select
                value={picked.id}
                onValueChange={(next) => next && onNode(next as string)}
                items={{ root: "Whole note", ...Object.fromEntries(headings.map((h) => [h.id, h.label])) }}
              >
                <SelectTrigger aria-label="Plan for" className="h-8 w-full text-sm max-lg:h-10 max-lg:text-[16px]/[calc(24/16)]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="root">Whole note</SelectItem>
                  {headings.map((h) => (
                    <SelectItem key={h.id} value={h.id}>
                      {h.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {/* Starts over when the node, or what is stored for it, changes. */}
              <PlanEditor key={`${docId}/${picked.id}/${current?.ownerId}/${current?.dueOn}`} docId={docId} node={picked} plan={current} plans={plans} />
            </>
          ) : null}
          {plans.plans.length === 0 ? (
            <p className="text-label text-sm leading-relaxed">{mayEdit ? "Nothing has an owner or a due date yet." : "Nothing here has an owner or a due date."}</p>
          ) : (
            <ul className="grid grid-cols-1 gap-1" aria-label="Planned">
              {byUrgency(plans.plans, today).map((plan) => (
                <PlanRow key={plan.id} docId={docId} plan={plan} plans={plans} picked={mayEdit && plan.id === current?.id} onPick={mayEdit ? () => onNode(plan.nodeId) : undefined} />
              ))}
            </ul>
          )}
          {!ledgerRead && late > 0 ? <p className="text-muted-foreground text-xs">{LEDGER_UNREAD}</p> : null}
        </>
      )}
      {handles.size === 1 && mayEdit && state === "ready" ? (
        <p className="text-label text-xs">You&apos;re the only one here. Invite members to share the work.</p>
      ) : null}
    </PanelSection>
  );
}

function PlanRow({ docId, plan, plans, picked, onPick }: { docId: string; plan: PlannedNode; plans: Plans; picked: boolean; onPick?: () => void }) {
  const [busy, setBusy] = useState(false);
  const place = threadPlace(plan);
  const what = (
    <>
      <span className="min-w-0">
        <span className="text-foreground block truncate text-sm">{place}</span>
        <span className="text-muted-foreground block truncate text-xs">{plan.ownerId ? authorName(plan.ownerId, plans.handles) : "No owner"}</span>
      </span>
      {plan.detached ? null : <PlanDue plan={plan} today={plans.today} />}
    </>
  );
  const row = "flex w-full min-w-0 items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left";

  async function remove() {
    setBusy(true);
    try {
      await setNodePlan(docId, { id: plan.nodeId, label: plan.nodeLabel }, { ownerId: null, dueOn: null });
      await plans.reload();
    } catch (error) {
      toast.error(writeFailureMessage(error, "It could not be removed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li data-testid="plan-row">
      {plan.detached ? (
        <div className={row}>
          {what}
          <span className="flex shrink-0 items-center gap-1">
            <StatusTag tone="warning" title="This heading was deleted from the note, or more than one reads like it now">
              heading gone
            </StatusTag>
            {onPick ? (
              <Button type="button" size="xs" variant="ghost" loading={busy} aria-label={`Remove the plan for ${place}`} onClick={() => void remove()}>
                Remove
              </Button>
            ) : null}
          </span>
        </div>
      ) : onPick ? (
        <button type="button" aria-pressed={picked} onClick={onPick} className={cn(row, "hover:bg-glass transition-colors focus-visible:focus-ring", picked && "bg-glass-strong")}>
          {what}
        </button>
      ) : (
        <div className={row}>{what}</div>
      )}
    </li>
  );
}
