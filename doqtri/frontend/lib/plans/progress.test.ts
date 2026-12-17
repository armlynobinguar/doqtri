import { describe, expect, it } from "vitest";
import { nodesToRead, planStatus, type NodePlan } from "@/lib/plans/progress";
import type { ChainNode } from "@/lib/stellar/contract-client";
import type { NodeStatus } from "@/lib/stellar/types";

const at = (hour: number) => new Date(Date.UTC(2026, 11, 17, hour)).toISOString();
const plan = (over: Partial<NodePlan> = {}): NodePlan => ({
  id: "p", docId: "d", nodeId: "h1", nodeLabel: "Ship", detached: false, ownerId: null, dueOn: "2026-12-16", nodeSince: null, trail: [], createdAt: at(1), ...over,
});
const node = (status: NodeStatus, hour: number, tool = "github"): ChainNode => ({ status, tool, artifactRef: "", updatedAt: Date.parse(at(hour)) / 1000 });
const on = (nodes: Record<string, ChainNode>) => (id: string) => nodes[id];

describe("planStatus", () => {
  it("is the node's status, even one signed before the plan was made", () => {
    expect(planStatus(plan(), on({ h1: node("Built", 0) }))).toBe("Built");
    expect(planStatus(plan(), on({}))).toBeNull();
  });

  // Ship was h1 and shipped at 3; at 5 a heading was inserted above it.
  const moved = plan({ nodeId: "h2", nodeSince: at(5), trail: [{ node_id: "h1", from: null, to: at(5) }] });

  it("stays with a heading that moved after it shipped", () => {
    expect(planStatus(moved, on({ h1: node("Verified", 3) }))).toBe("Verified");
  });

  it("never takes another heading's status", () => {
    // Signed on h1 once something else had that id, and on h2 before Ship came to it.
    expect(planStatus(moved, on({ h1: node("Verified", 6), h2: node("Built", 4) }))).toBeNull();
  });

  it("takes the latest of the ones that are its own", () => {
    expect(planStatus(moved, on({ h1: node("Building", 3), h2: node("Built", 7) }))).toBe("Built");
  });

  it("counts a mindmap marked done, for what was planned by then", () => {
    const done = { root: node("Verified", 4, "doqtri-done") };
    expect(planStatus(plan(), on(done))).toBe("Verified");
    expect(planStatus(plan({ createdAt: at(6) }), on(done))).toBeNull();
    expect(planStatus(plan(), on({ root: node("Verified", 4) }))).toBeNull();
  });
});

it("reads the note's root and every id the heading has had, once each", () => {
  const trail = [{ node_id: "h1", from: null, to: at(2) }, { node_id: "h3", from: at(2), to: at(3) }];
  expect(nodesToRead(plan({ trail })).map((n) => n.nodeId)).toEqual(["h1", "root", "h3"]);
});
