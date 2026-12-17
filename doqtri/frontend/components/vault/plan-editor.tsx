"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { Plans } from "@/hooks/use-plans";
import { authorName } from "@/lib/comments/threads";
import { setNodePlan } from "@/lib/plans/client";
import type { PlannedNode } from "@/lib/plans/due";
import { writeFailureMessage } from "@/lib/write-outcome";

const NOBODY = "none";
const CONTROL = "h-8 text-sm max-lg:h-10 max-lg:text-[16px]/[calc(24/16)]";

/** Sets one node's owner and due date. Mount it with a key per node, so it starts from that node's plan. */
export function PlanEditor({ docId, node, plan, plans }: { docId: string; node: { id: string; label: string }; plan: PlannedNode | undefined; plans: Plans }) {
  const { people, handles, reload } = plans;
  const [ownerId, setOwnerId] = useState(plan?.ownerId ?? null);
  const [dueOn, setDueOn] = useState(plan?.dueOn ?? "");
  const [busy, setBusy] = useState(false);
  const changed = ownerId !== (plan?.ownerId ?? null) || dueOn !== (plan?.dueOn ?? "");

  // Members who can be named, and whoever has it now even if they have left.
  const owners = people.filter((p) => handles.has(p.userId)).map((p) => [p.userId, handles.get(p.userId)!] as const);
  if (ownerId && !handles.has(ownerId)) owners.push([ownerId, authorName(ownerId, handles)]);

  async function save(next: { ownerId: string | null; dueOn: string | null }) {
    setBusy(true);
    try {
      await setNodePlan(docId, node, next);
      setOwnerId(next.ownerId);
      setDueOn(next.dueOn ?? "");
      await reload();
    } catch (error) {
      toast.error(writeFailureMessage(error, "It could not be saved"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="grid gap-2"
      data-testid="plan-editor"
      onSubmit={(event) => {
        event.preventDefault();
        if (changed && !busy) void save({ ownerId, dueOn: dueOn || null });
      }}
    >
      <div className="grid grid-cols-2 gap-2">
        <label className="text-muted-foreground grid min-w-0 gap-1 text-xs">
          Owner
          <Select
            value={ownerId ?? NOBODY}
            onValueChange={(next) => next && setOwnerId(next === NOBODY ? null : (next as string))}
            items={{ [NOBODY]: "Nobody", ...Object.fromEntries(owners) }}
          >
            <SelectTrigger aria-label="Owner" className={`w-full min-w-0 ${CONTROL}`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NOBODY}>Nobody</SelectItem>
              {owners.map(([id, name]) => (
                <SelectItem key={id} value={id}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
        <label className="text-muted-foreground grid min-w-0 gap-1 text-xs">
          Due
          <Input type="date" min="2000-01-01" max="2100-12-31" value={dueOn} onChange={(event) => setDueOn(event.target.value)} className={`px-2 md:text-sm ${CONTROL}`} />
        </label>
      </div>
      {changed || plan ? (
        <div className="flex justify-end gap-1.5">
          {plan ? (
            <Button type="button" size="xs" variant="ghost" disabled={busy} onClick={() => void save({ ownerId: null, dueOn: null })}>
              Clear
            </Button>
          ) : null}
          <Button type="submit" size="xs" loading={busy} disabled={!changed}>
            Save
          </Button>
        </div>
      ) : null}
    </form>
  );
}
