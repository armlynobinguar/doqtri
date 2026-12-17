import type { ChainNode } from "@/lib/stellar/contract-client";
import type { NodeStatus } from "@/lib/stellar/types";

/**
 * How far along a planned heading is, from the ledger (WP-1.7). Pure.
 *
 * The ledger keeps a status per node id, and ids are positional: once a
 * heading is inserted above it, "h1 is Verified" is about whatever was h1
 * when that was signed. A plan remembers the ids its heading has had and
 * when (backend migration 20261217110000), so a status counts only if it was
 * signed while the heading had that id.
 */

/** An id the heading had before: from when (null: since before the plan) until when. */
export type TrailStep = { node_id: string; from: string | null; to: string };

export type NodePlan = {
  id: string;
  docId: string;
  /** `root` for the whole note. */
  nodeId: string;
  nodeLabel: string;
  /** Its heading is gone from the note. */
  detached: boolean;
  ownerId: string | null;
  /** YYYY-MM-DD, a day rather than a moment. */
  dueOn: string | null;
  nodeSince: string | null;
  trail: TrailStep[];
  createdAt: string;
};

/** What "Mark mindmap done" records on the root node (ship-panel.tsx). */
const DONE_TOOL = "doqtri-done";

/** Every node whose record could say how a plan stands. */
export function nodesToRead(plan: NodePlan): { docId: string; nodeId: string }[] {
  return [...new Set([plan.nodeId, "root", ...plan.trail.map((step) => step.node_id)])].map((nodeId) => ({ docId: plan.docId, nodeId }));
}

/** The heading's status; null when none was recorded for it. `nodeOf` answers for this plan's note. */
export function planStatus(plan: NodePlan, nodeOf: (nodeId: string) => ChainNode | undefined): NodeStatus | null {
  // Marking the whole mindmap done finishes everything planned by then.
  const root = nodeOf("root");
  if (root?.status === "Verified" && root.tool === DONE_TOOL && root.updatedAt * 1000 >= Date.parse(plan.createdAt)) return "Verified";

  const places = [...plan.trail, { node_id: plan.nodeId, from: plan.nodeSince, to: null }];
  let latest: ChainNode | null = null;
  for (const place of places) {
    const node = nodeOf(place.node_id);
    if (!node) continue;
    const signed = node.updatedAt * 1000;
    if (place.from !== null && signed < Date.parse(place.from)) continue;
    if (place.to !== null && signed > Date.parse(place.to)) continue;
    if (!latest || node.updatedAt > latest.updatedAt) latest = node;
  }
  return (latest?.status ?? null) as NodeStatus | null;
}

/** Built counts as done: Verified is the check on top of it. */
export const isDone = (status: NodeStatus | null) => status === "Built" || status === "Verified";
