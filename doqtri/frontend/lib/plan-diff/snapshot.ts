import { buildMindmap, type MindmapNode } from "@/lib/mindmap";
import type { ChainNodeState } from "@/lib/plan-diff/chain-state";
import type { PlanNode, PlanSnapshot } from "@/lib/plan-diff/diff";

/*
 * One version's snapshot for the diff (WP-4.8, DOQ-73), from what can be
 * checked:
 *  - statuses: always from the ledger (chain-state.ts), proven on-chain;
 *  - headings: only from a text whose SHA-256 is that version's anchored
 *    hash, so they are exactly the version's headings. That text is a copy
 *    the viewer supplies (hashed in the browser, never uploaded), or, for
 *    the latest version, the owner's note when they publish headings and it
 *    still matches (lib/audit/public-headings.ts).
 * Doqtri keeps no copy of past versions, so there is nothing else to use.
 */

/** A version's headings as diff nodes, root first, in document order. Statuses are not set. */
export function headingNodes(tree: MindmapNode): PlanNode[] {
  const out: PlanNode[] = [];
  const walk = (node: MindmapNode, depth: number, parent: MindmapNode | null, path: string[]) => {
    out.push({
      id: node.id,
      label: node.label.trim(),
      depth,
      parentId: parent?.id,
      path,
      status: null,
    });
    const childPath = depth === 0 ? [] : [...path, node.label.trim()];
    for (const child of node.children) walk(child, depth + 1, node, childPath);
  };
  walk(tree, 0, null, []);
  return out;
}

/** Headings of a markdown text, the title as the root. */
export function headingNodesOf(title: string, markdown: string): PlanNode[] {
  return headingNodes(buildMindmap(title, markdown));
}

/** `root`, then `h0`, `h1`, ... by number, then any other id the ledger holds, by name. */
export function compareNodeIds(a: string, b: string): number {
  const rank = (id: string): [number, number, string] => {
    if (id === "root") return [0, 0, ""];
    const m = /^h(\d+)$/.exec(id);
    if (m) return [1, Number(m[1]), ""];
    return [2, 0, id];
  };
  const [ra, na, sa] = rank(a);
  const [rb, nb, sb] = rank(b);
  return ra - rb || na - nb || sa.localeCompare(sb);
}

export type SnapshotInput = {
  version: number;
  txHash: string | null;
  /** The ledger's statuses as of this version. */
  state: Map<string, ChainNodeState>;
  /** This version's headings, when a hash-matched text gave them. */
  headings?: PlanNode[] | null;
};

/** Ledger nodes only, labelled from this version's own headings when known. */
function chainNodes(input: SnapshotInput): PlanNode[] {
  const byId = new Map((input.headings ?? []).map((node) => [node.id, node]));
  return [...input.state.keys()].sort(compareNodeIds).map((id) => {
    const heading = byId.get(id);
    const chain = input.state.get(id)!;
    return { ...(heading ?? { id }), id, status: chain.status, statusTx: chain.txHash, statusBy: statusBy(chain) };
  });
}

/** Who and what set a status, as the ledger says. */
function statusBy(chain: ChainNodeState | undefined): PlanNode["statusBy"] {
  return chain ? { tool: chain.tool, signer: chain.signer ?? null, artifactRef: chain.artifactRef } : null;
}

/** Headings, each with its ledger status as of this version. */
function headingSnapshotNodes(input: SnapshotInput): PlanNode[] {
  return (input.headings ?? []).map((node) => {
    const chain = input.state.get(node.id);
    return { ...node, status: chain?.status ?? null, statusTx: chain?.txHash ?? null, statusBy: statusBy(chain) };
  });
}

/**
 * The two snapshots to diff. With both versions' headings known they are
 * compared by heading; otherwise both are the ledger's nodes, compared by id
 * (a side's own headings, when known, only label its nodes).
 */
export function buildSnapshots(from: SnapshotInput, to: SnapshotInput): { from: PlanSnapshot; to: PlanSnapshot } {
  const headings = Boolean(from.headings && to.headings);
  const nodes = headings ? headingSnapshotNodes : chainNodes;
  return {
    from: { version: from.version, txHash: from.txHash, headings, nodes: nodes(from) },
    to: { version: to.version, txHash: to.txHash, headings, nodes: nodes(to) },
  };
}

/** Ledger statuses on ids that no heading of this version has (a stale position). */
export function unplacedStatuses(input: SnapshotInput): string[] {
  if (!input.headings) return [];
  const ids = new Set(input.headings.map((node) => node.id));
  return [...input.state.keys()].filter((id) => !ids.has(id)).sort(compareNodeIds);
}
