/*
 * Plan vs shipped between two anchored versions (WP-4.8, DOQ-73). Pure.
 *
 * A snapshot is one version's mindmap nodes in document order. Each node has
 * its positional id (`root`, `h0`, ...) and its status on the ledger as of
 * that version, when it has one. When the version's headings are known (a
 * copy whose hash matches, or the owner's published headings) each node
 * also has its label, depth, parent and ancestors' labels.
 *
 * How nodes are matched:
 *  - Both sides with headings: by heading, never by id, since ids are
 *    positions and shift whenever a heading is inserted above.
 *      0. the root (the title) matches the root;
 *      1. same label under the same ancestors, the k-th such heading on one
 *         side to the k-th on the other: duplicate headings keep their
 *         order, and a reorder among siblings is not a change;
 *      2. a label left on exactly one heading on each side: the same
 *         heading, moved (a nested move when its parent changed);
 *      3. one unmatched heading on each side at the same depth, between the
 *         same matched neighbours: renamed;
 *      4. under a parent that matched (a renamed one, say), same label,
 *         k-th to k-th;
 *      5. everything else was dropped or added.
 *  - Otherwise, by id: the only identity the ledger has.
 * A matched heading whose parent matched a different heading has moved.
 * Every matched pair whose status differs is a status change.
 */

export type PlanNode = {
  /** Positional id in this version (`root`, `h0`, ...). */
  id: string;
  label?: string;
  /** 0 for the root, 1 for a top-level heading, ... */
  depth?: number;
  /** The parent's id in the same version; absent for the root. */
  parentId?: string;
  /** Labels of the node's ancestors below the root, outermost first. */
  path?: string[];
  /** Status on the ledger as of this version; null when it never had one. */
  status: string | null;
  /** The transaction that set that status. */
  statusTx?: string | null;
  /** Who and what set it, from the ledger: for the GitHub bot's label (DOQ-76). */
  statusBy?: { tool: string; signer: string | null; artifactRef: string } | null;
};

export type PlanSnapshot = {
  version: number;
  /** The transaction that anchored this version's hash. */
  txHash: string | null;
  /** Whether nodes carry labels, depths, parents and paths. */
  headings: boolean;
  nodes: PlanNode[];
};

export type PlanChange =
  | { kind: "added"; to: PlanNode; txHash: string | null }
  | { kind: "dropped"; from: PlanNode; txHash: string | null }
  | { kind: "renamed"; from: PlanNode; to: PlanNode; txHash: string | null }
  | { kind: "moved"; from: PlanNode; to: PlanNode; txHash: string | null }
  | { kind: "status"; from: PlanNode; to: PlanNode; txHash: string | null };

export type PlanDiffSummary = {
  added: number;
  dropped: number;
  renamed: number;
  moved: number;
  /** Status changes on nodes in both versions. */
  statusChanged: number;
  /** Of those, how many became Verified. */
  statusToVerified: number;
  /** Added nodes that arrived Verified. */
  addedVerified: number;
};

export type PlanDiff = {
  /** "headings" when both sides had headings, else "ids". */
  matchedBy: "headings" | "ids";
  changes: PlanChange[];
  summary: PlanDiffSummary;
  /** Matched pairs, from-node id -> to-node id. */
  pairs: Map<string, string>;
};

const SEP = "\u0000";

function pathKey(node: PlanNode): string {
  return [...(node.path ?? []), node.label ?? ""].join(SEP);
}

/** Groups indexes of nodes not yet used by a key, in document order. */
function groupBy(nodes: readonly PlanNode[], used: (i: number) => boolean, key: (node: PlanNode, i: number) => string | null) {
  const groups = new Map<string, number[]>();
  nodes.forEach((node, i) => {
    if (used(i)) return;
    const k = key(node, i);
    if (k === null) return;
    groups.set(k, [...(groups.get(k) ?? []), i]);
  });
  return groups;
}

/** Pairs nodes from -> to by heading, as above. Returns from index -> to index. */
function matchByHeadings(from: readonly PlanNode[], to: readonly PlanNode[]): Map<number, number> {
  const pairs = new Map<number, number>();
  const usedTo = new Set<number>();
  const pair = (i: number, j: number) => {
    pairs.set(i, j);
    usedTo.add(j);
  };
  const fromUsed = (i: number) => pairs.has(i);
  const toUsed = (j: number) => usedTo.has(j);

  // 0. The root is the title.
  const fromRoot = from.findIndex((n) => n.id === "root");
  const toRoot = to.findIndex((n) => n.id === "root");
  if (fromRoot >= 0 && toRoot >= 0) pair(fromRoot, toRoot);

  // 1. Same label under the same ancestors, k-th to k-th.
  const toByPath = groupBy(to, toUsed, pathKey);
  from.forEach((node, i) => {
    if (fromUsed(i)) return;
    const j = toByPath.get(pathKey(node))?.shift();
    if (j !== undefined) pair(i, j);
  });

  // 2. A label left on exactly one heading on each side.
  const label = (node: PlanNode) => node.label ?? "";
  const fromByLabel = groupBy(from, fromUsed, label);
  const toByLabel = groupBy(to, toUsed, label);
  for (const [key, fromIdx] of fromByLabel) {
    const toIdx = toByLabel.get(key);
    if (fromIdx.length === 1 && toIdx?.length === 1) pair(fromIdx[0], toIdx[0]);
  }

  // 3. Renames: alone in the same slot between matched neighbours, at the same depth.
  const neighbourSlot = (length: number, i: number, matchedAt: (k: number) => number | undefined) => {
    let prev = -1;
    for (let k = i - 1; k >= 0; k--) {
      const m = matchedAt(k);
      if (m !== undefined) {
        prev = m;
        break;
      }
    }
    let next = Infinity;
    for (let k = i + 1; k < length; k++) {
      const m = matchedAt(k);
      if (m !== undefined) {
        next = m;
        break;
      }
    }
    return `${prev}:${next}`;
  };
  const fromSlots = groupBy(from, fromUsed, (node, i) => `${neighbourSlot(from.length, i, (k) => pairs.get(k))}|${node.depth ?? 0}`);
  const toSlots = groupBy(to, toUsed, (node, j) => `${neighbourSlot(to.length, j, (k) => (usedTo.has(k) ? k : undefined))}|${node.depth ?? 0}`);
  for (const [key, fromIdx] of fromSlots) {
    const toIdx = toSlots.get(key);
    if (fromIdx.length === 1 && toIdx?.length === 1) pair(fromIdx[0], toIdx[0]);
  }

  // 4. Under a matched parent, same label, k-th to k-th.
  const fromIndexOfId = new Map(from.map((node, i) => [node.id, i]));
  const toUnderParent = groupBy(to, toUsed, (node) => (node.parentId ? `${node.parentId}${SEP}${label(node)}` : null));
  from.forEach((node, i) => {
    if (fromUsed(i) || !node.parentId) return;
    const parentFrom = fromIndexOfId.get(node.parentId);
    const parentTo = parentFrom === undefined ? undefined : pairs.get(parentFrom);
    if (parentTo === undefined) return;
    const j = toUnderParent.get(`${to[parentTo].id}${SEP}${label(node)}`)?.shift();
    if (j !== undefined && !usedTo.has(j)) pair(i, j);
  });

  return pairs;
}

function matchByIds(from: readonly PlanNode[], to: readonly PlanNode[]): Map<number, number> {
  const toIndex = new Map(to.map((node, j) => [node.id, j]));
  const pairs = new Map<number, number>();
  from.forEach((node, i) => {
    const j = toIndex.get(node.id);
    if (j !== undefined) pairs.set(i, j);
  });
  return pairs;
}

export function diffPlans(from: PlanSnapshot, to: PlanSnapshot): PlanDiff {
  const matchedBy = from.headings && to.headings ? "headings" : "ids";
  const pairs = matchedBy === "headings" ? matchByHeadings(from.nodes, to.nodes) : matchByIds(from.nodes, to.nodes);
  const idPairs = new Map<string, string>();
  for (const [i, j] of pairs) idPairs.set(from.nodes[i].id, to.nodes[j].id);

  const fromOf = new Map<number, number>();
  for (const [i, j] of pairs) fromOf.set(j, i);
  const changes: PlanChange[] = [];

  // In the newer version's order, then what was dropped.
  to.nodes.forEach((node, j) => {
    const i = fromOf.get(j);
    if (i === undefined) {
      // A node that arrived with a status links that status's transaction.
      changes.push({ kind: "added", to: node, txHash: node.statusTx ?? to.txHash });
      return;
    }
    const before = from.nodes[i];
    if (matchedBy === "headings" && node.id !== "root") {
      if ((before.label ?? "") !== (node.label ?? "")) {
        changes.push({ kind: "renamed", from: before, to: node, txHash: to.txHash });
      }
      const parentNow = before.parentId === undefined ? undefined : idPairs.get(before.parentId);
      if (parentNow !== node.parentId) {
        changes.push({ kind: "moved", from: before, to: node, txHash: to.txHash });
      }
    }
    if ((before.status ?? null) !== (node.status ?? null)) {
      changes.push({ kind: "status", from: before, to: node, txHash: node.statusTx ?? to.txHash });
    }
  });
  from.nodes.forEach((node, i) => {
    if (!pairs.has(i)) changes.push({ kind: "dropped", from: node, txHash: to.txHash });
  });

  return { matchedBy, changes, summary: summarizeChanges(changes), pairs: idPairs };
}

export function summarizeChanges(changes: readonly PlanChange[]): PlanDiffSummary {
  const summary: PlanDiffSummary = {
    added: 0,
    dropped: 0,
    renamed: 0,
    moved: 0,
    statusChanged: 0,
    statusToVerified: 0,
    addedVerified: 0,
  };
  for (const change of changes) {
    switch (change.kind) {
      case "added":
        summary.added += 1;
        if (change.to.status === "Verified") summary.addedVerified += 1;
        break;
      case "dropped":
        summary.dropped += 1;
        break;
      case "renamed":
        summary.renamed += 1;
        break;
      case "moved":
        summary.moved += 1;
        break;
      case "status":
        summary.statusChanged += 1;
        if (change.to.status === "Verified") summary.statusToVerified += 1;
        break;
    }
  }
  return summary;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "+4 nodes, −1, 1 renamed, 3 moved to Verified", or "No changes". */
export function formatSummary(summary: PlanDiffSummary): string {
  const parts: string[] = [];
  if (summary.added) parts.push(`+${plural(summary.added, "node", "nodes")}`);
  if (summary.dropped) parts.push(`−${summary.dropped}`);
  if (summary.renamed) parts.push(`${summary.renamed} renamed`);
  if (summary.moved) parts.push(`${summary.moved} moved in the plan`);
  const verified = summary.statusToVerified + summary.addedVerified;
  if (verified) parts.push(`${verified} moved to Verified`);
  const other = summary.statusChanged - summary.statusToVerified;
  if (other) parts.push(plural(other, "other status change", "other status changes"));
  return parts.length ? parts.join(", ") : "No changes";
}
