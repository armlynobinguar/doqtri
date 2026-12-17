import { planRemap, type Heading, type RemapLink } from "@/lib/node-remap";

/**
 * Keeping what people attach to a heading on that heading (WP-1.7).
 *
 * Node ids are positional, so a save that adds or moves a heading shifts
 * them. Links already follow their headings (lib/node-remap.ts, R-03); this
 * uses the same plan for anything else that stores `(node_id, node_label)`.
 * Unlike links, several things may sit on one heading, so they are planned
 * once per place and moved together.
 *
 * A heading that was deleted, or that can't be told apart from others any
 * more, leaves its anchors `detached`: kept, and shown with the label they
 * had. They reattach if the heading comes back.
 *
 * Pure: lib/node-anchor-save.ts reads and writes the rows.
 */

/** A row attached to a node, as every such table stores it. */
export type NodeAnchorRow = { id: string; node_id: string; node_label: string; detached: boolean };

/** One row of a remap function's p_changes. */
export type NodeAnchorChange = { id: string; node_id: string; node_label?: string; detached: boolean };

const placeOf = (row: NodeAnchorRow) => JSON.stringify([row.node_id, row.node_label, row.detached]);

/** The rows a save moves, renames, detaches or reattaches; the rest are left out. */
export function anchorChanges(rows: readonly NodeAnchorRow[], after: Heading[], before: Heading[] | null): NodeAnchorChange[] {
  const places = new Map<string, NodeAnchorRow[]>();
  for (const row of rows) places.set(placeOf(row), [...(places.get(placeOf(row)) ?? []), row]);

  // A qdit link is the kind that takes a new label and can be flagged, which
  // is how an anchor behaves.
  const links: RemapLink[] = [...places].map(([id, [row]]) => ({
    id,
    provider: "qdit",
    nodeId: row.node_id,
    nodeLabel: row.node_label,
    qditState: row.detached ? "broken" : "linked",
  }));

  const changes: NodeAnchorChange[] = [];
  for (const [place, outcome] of planRemap(links, after, before)) {
    for (const row of places.get(place)!) {
      let next = { node_id: row.node_id, node_label: row.node_label, detached: false };
      if (outcome.kind === "move") next = { ...next, node_id: outcome.to };
      else if (outcome.kind === "rename") next = { ...next, node_id: outcome.to, node_label: outcome.label };
      else if (outcome.kind === "park") next = { ...next, node_id: outcome.to, detached: true };
      else if (outcome.kind !== "keep") next = { ...next, detached: true };
      if (next.node_id === row.node_id && next.node_label === row.node_label && next.detached === row.detached) continue;
      changes.push({
        id: row.id,
        node_id: next.node_id,
        ...(next.node_label === row.node_label ? {} : { node_label: next.node_label }),
        detached: next.detached,
      });
    }
  }
  return changes;
}
