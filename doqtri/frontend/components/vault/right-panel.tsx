"use client";

import { useMemo, useRef, useState } from "react";
import { MessageSquareIcon } from "lucide-react";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { GraphPanel } from "@/components/vault/graph-panel";
import { MindmapPanel } from "@/components/vault/mindmap-panel";
import { BacklinksList } from "@/components/vault/backlinks-list";
import { CommentsPanel } from "@/components/vault/comments-panel";
import { PlanChip } from "@/components/vault/plan-due";
import { PlansPanel } from "@/components/vault/plans-panel";
import { ShipPanel } from "@/components/vault/ship-panel";
import { useVaultStatus, type RightTab } from "@/components/vault/vault-status";
import type { MindmapRebuild } from "@/components/vault/use-mindmap-rebuild";
import { useComments } from "@/hooks/use-comments";
import { useNotePlans } from "@/hooks/use-plans";
import { openThreadCounts } from "@/lib/comments/threads";
import type { Doc } from "@/lib/types";
import { cn } from "@/lib/utils";

export function RightPanel({
  docs,
  activeId,
  title,
  markdown,
  concept,
  onSave,
  showShip = true,
}: {
  /** All notes, with the active one carrying the live editor text. */
  docs: Doc[];
  activeId: string;
  title: string;
  markdown: string;
  /** The active note's concept map (null when it has none) and its rebuild. */
  concept: MindmapRebuild;
  /** Saves the note now and resolves with the text stored; see ShipPanel. */
  onSave: () => Promise<string>;
  /** Off on phones, where the ship panel is a view of its own. */
  showShip?: boolean;
}) {
  const { rightTab, setRightTab } = useVaultStatus();
  const comments = useComments(activeId);
  // The node being commented on: a heading, or the note itself.
  const [place, setPlace] = useState("root");
  const openThreads = useMemo(() => openThreadCounts(comments.threads), [comments.threads]);
  const plans = useNotePlans(activeId);
  // The node whose owner and due date are being set.
  const [planned, setPlanned] = useState("root");
  const commentsRef = useRef<HTMLDivElement | null>(null);

  const plansRef = useRef<HTMLDivElement | null>(null);

  function showPlan(nodeId: string) {
    setPlanned(nodeId);
    plansRef.current?.scrollIntoView({ block: "start" });
  }

  function commentOn(nodeId: string) {
    setPlace(nodeId);
    commentsRef.current?.scrollIntoView({ block: "start" });
    commentsRef.current?.querySelector("textarea")?.focus({ preventScroll: true });
  }

  return (
    <div className="bg-sidebar flex h-full min-h-0 flex-col" data-testid="right-panel">
      <div className="border-border flex h-11 shrink-0 items-center border-b px-2">
        <Tabs
          value={rightTab}
          onValueChange={(value) => setRightTab(value as RightTab)}
        >
          <TabsList className="h-8">
            <TabsTrigger
              value="graph"
              className="text-muted-foreground px-3 text-sm"
            >
              Graph
            </TabsTrigger>
            <TabsTrigger
              value="mindmap"
              className="text-muted-foreground px-3 text-sm"
            >
              Mindmap
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      {/*
        Rendered conditionally rather than with TabsContent so the force
        simulation is not left running behind the mindmap.
      */}
      {/*
        A flex column, not a plain block: both panels size themselves with
        `flex-1`, and the graph measures its own height to size the canvas. In a
        block parent that measurement resolves to 0 and the graph never paints.
      */}
      {/*
        Everything under the tabs scrolls as one column. The graph keeps a floor
        height so a tall ship panel scrolls into view instead of crushing the
        canvas to nothing (and clipping the controls below it).
      */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <div className="flex min-h-64 flex-1 flex-col overflow-hidden">
          {rightTab === "graph" ? (
            <GraphPanel docs={docs} activeId={activeId} />
          ) : (
            <MindmapPanel
              docId={activeId}
              title={title}
              markdown={markdown}
              concept={concept}
              nodeAside={(heading) => {
                const plan = plans.plans.find((p) => p.nodeId === heading.id && !p.detached);
                return (
                  <span className="flex min-w-0 shrink-0 items-center">
                    {plan ? <PlanChip plan={plan} today={plans.today} handles={plans.handles} onOpen={() => showPlan(heading.id)} /> : null}
                    {comments.state === "ready" ? (
                      <NodeComments label={heading.label} count={openThreads.get(heading.id) ?? 0} onOpen={() => commentOn(heading.id)} />
                    ) : null}
                  </span>
                );
              }}
            />
          )}
        </div>

        <BacklinksList docs={docs} activeId={activeId} />
        <div className="shrink-0" ref={plansRef}>
          <PlansPanel docId={activeId} title={title} markdown={markdown} plans={plans} node={planned} onNode={setPlanned} />
        </div>
        <div className="shrink-0" ref={commentsRef}>
          <CommentsPanel title={title} markdown={markdown} notes={comments} place={place} onPlace={setPlace} />
        </div>
        {showShip && (
          <div className="shrink-0">
            <ShipPanel docId={activeId} title={title} markdown={markdown} onSave={onSave} />
          </div>
        )}
      </div>
    </div>
  );
}

/** Beside a mindmap node: how many threads are open on its heading, and the way to them. */
function NodeComments({ label, count, onOpen }: { label: string; count: number; onOpen: () => void }) {
  return (
    <button
      type="button"
      aria-label={count > 0 ? `${count} open ${count === 1 ? "thread" : "threads"} on ${label}` : `Comment on ${label}`}
      onClick={onOpen}
      className={cn(
        "hover:text-foreground flex shrink-0 items-center gap-1 rounded-md px-1 py-0.5 text-xs tabular-nums transition-colors focus-visible:focus-ring pointer-coarse:px-2 pointer-coarse:py-1.5",
        count > 0 ? "text-foreground" : "text-label/60",
      )}
    >
      {count > 0 ? count : null}
      <MessageSquareIcon className="size-3" strokeWidth={1.75} aria-hidden />
    </button>
  );
}
