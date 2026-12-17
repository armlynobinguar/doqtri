import { normalizeConcept, type ConceptNode, type DocMindmap } from "@/lib/mindmap-types";
import type { Heading } from "@/lib/node-remap";

/**
 * Which heading each node of a note's mindmap stands for (WP-1.7).
 *
 * Comments, like links and node status, belong to headings (D-11). In a map
 * made from headings the nodes are the headings. A concept map's nodes have
 * ids of their own, so a node stands for the heading it is worded like, if
 * there is exactly one; a concept the text has no heading for stands for none.
 */
export function headingsOfMap(map: DocMindmap, headings: readonly Heading[], derived: boolean): Map<string, Heading> {
  const byId = new Map(headings.map((h) => [h.id, h]));
  const byLabel = new Map<string, Heading | null>();
  for (const h of headings) byLabel.set(normalizeConcept(h.label), byLabel.has(normalizeConcept(h.label)) ? null : h);

  const found = new Map<string, Heading>();
  const walk = (nodes: ConceptNode[]) => {
    for (const node of nodes) {
      const heading = derived ? byId.get(node.id) : byLabel.get(normalizeConcept(node.label));
      if (heading) found.set(node.id, heading);
      walk(node.children);
    }
  };
  walk(map.root.children);
  return found;
}
