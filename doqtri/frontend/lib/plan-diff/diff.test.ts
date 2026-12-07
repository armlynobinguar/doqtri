import { describe, expect, it } from "vitest";
import { diffPlans, formatSummary, summarizeChanges, type PlanChange, type PlanNode, type PlanSnapshot } from "@/lib/plan-diff/diff";
import { headingNodesOf } from "@/lib/plan-diff/snapshot";

const TX_FROM = "a".repeat(64);
const TX_TO = "b".repeat(64);

/** A heading snapshot of `markdown`, with statuses by label ("Label": "Verified"). */
function headings(version: number, markdown: string, statuses: Record<string, string> = {}): PlanSnapshot {
  const nodes = headingNodesOf("Plan", markdown).map((node) => ({
    ...node,
    status: statuses[node.label ?? ""] ?? null,
    statusTx: statuses[node.label ?? ""] ? `${node.id}-tx` : null,
  }));
  return { version, txHash: version === 1 ? TX_FROM : TX_TO, headings: true, nodes };
}

function ids(version: number, statuses: Record<string, string>): PlanSnapshot {
  const nodes: PlanNode[] = Object.entries(statuses).map(([id, status]) => ({ id, status, statusTx: `${id}-v${version}` }));
  return { version, txHash: version === 1 ? TX_FROM : TX_TO, headings: false, nodes };
}

const kinds = (changes: PlanChange[]) =>
  changes.map((c) => {
    switch (c.kind) {
      case "added":
        return `added ${c.to.label ?? c.to.id}`;
      case "dropped":
        return `dropped ${c.from.label ?? c.from.id}`;
      case "renamed":
        return `renamed ${c.from.label} -> ${c.to.label}`;
      case "moved":
        return `moved ${c.to.label}`;
      case "status":
        return `status ${c.to.label ?? c.to.id} ${c.from.status ?? "none"} -> ${c.to.status ?? "none"}`;
    }
  });

describe("diffPlans by heading", () => {
  it("finds nothing between identical plans", () => {
    const md = "# A\n## B\n# C";
    const diff = diffPlans(headings(1, md), headings(2, md));
    expect(diff.matchedBy).toBe("headings");
    expect(diff.changes).toEqual([]);
  });

  it("does not report a reorder of siblings, though every id shifted", () => {
    const diff = diffPlans(headings(1, "# A\n# B\n# C"), headings(2, "# C\n# A\n# B"));
    expect(diff.changes).toEqual([]);
    expect(diff.pairs.get("h0")).toBe("h1"); // A moved from h0 to h1
  });

  it("finds added and dropped headings, even when an insert shifts every id after it", () => {
    const diff = diffPlans(headings(1, "# A\n# B\n# Old"), headings(2, "# New\n# A\n# B"));
    expect(kinds(diff.changes)).toEqual(["added New", "dropped Old"]);
  });

  it("finds a rename: one heading changed, in the same place", () => {
    const diff = diffPlans(headings(1, "# A\n# Auth flow\n# C"), headings(2, "# A\n# Sign-in flow\n# C"));
    expect(kinds(diff.changes)).toEqual(["renamed Auth flow -> Sign-in flow"]);
  });

  it("does not guess a rename when two headings changed in the same place", () => {
    const diff = diffPlans(headings(1, "# A\n# X\n# Y\n# C"), headings(2, "# A\n# P\n# Q\n# C"));
    expect(kinds(diff.changes)).toEqual(["added P", "added Q", "dropped X", "dropped Y"]);
  });

  it("does not call it a rename across levels", () => {
    const diff = diffPlans(headings(1, "# A\n# X\n# C"), headings(2, "# A\n## Y\n# C"));
    expect(kinds(diff.changes)).toEqual(["added Y", "dropped X"]);
  });

  it("keeps the children of a renamed heading, even when they repeat other headings", () => {
    const before = "# Phase 1\n## Tasks\n# Phase 2\n## Tasks";
    const after = "# Phase 1\n## Tasks\n# Launch\n## Tasks";
    const diff = diffPlans(headings(1, before), headings(2, after));
    expect(kinds(diff.changes)).toEqual(["renamed Phase 2 -> Launch"]);
  });

  it("matches duplicate headings in order, so the second one's status stays its own", () => {
    const before = "# Phase 1\n## Tasks\n# Phase 2\n## Tasks";
    const from = headings(1, before);
    const to = headings(2, before);
    // Only Phase 2's Tasks (h3) became Verified.
    to.nodes = to.nodes.map((n) => (n.id === "h3" ? { ...n, status: "Verified", statusTx: "t3" } : n));
    const diff = diffPlans(from, to);
    expect(diff.changes).toHaveLength(1);
    expect(diff.changes[0]).toMatchObject({ kind: "status", from: { id: "h3" }, to: { id: "h3", status: "Verified" }, txHash: "t3" });
  });

  it("finds a nested move: same heading, new parent", () => {
    const diff = diffPlans(headings(1, "# Backend\n## Billing\n# Frontend"), headings(2, "# Backend\n# Frontend\n## Billing"));
    expect(kinds(diff.changes)).toEqual(["moved Billing"]);
  });

  it("does not call a heading moved when only its parent was renamed", () => {
    const diff = diffPlans(headings(1, "# Backend\n## Billing"), headings(2, "# Server\n## Billing"));
    expect(kinds(diff.changes)).toEqual(["renamed Backend -> Server"]);
  });

  it("finds status changes on matched headings, linked to the status's transaction", () => {
    const diff = diffPlans(
      headings(1, "# A\n# B", { A: "Building" }),
      headings(2, "# New\n# A\n# B", { A: "Verified", B: "Built" }),
    );
    expect(kinds(diff.changes)).toEqual(["added New", "status A Building -> Verified", "status B none -> Built"]);
    const status = diff.changes.find((c) => c.kind === "status" && c.to.label === "A")!;
    expect(status.txHash).toBe("h1-tx");
  });

  it("links added, dropped and renamed headings to the newer version's anchoring transaction", () => {
    const diff = diffPlans(headings(1, "# A\n# Old"), headings(2, "# A\n# B\n# C"));
    for (const change of diff.changes) expect(change.txHash).toBe(TX_TO);
  });

  it("always matches the root, whatever the title", () => {
    const from = headings(1, "# A");
    const to = headings(2, "# A");
    to.nodes[0] = { ...to.nodes[0], label: "Renamed title" };
    expect(diffPlans(from, to).changes).toEqual([]);
  });
});

describe("diffPlans by id", () => {
  it("matches the ledger's nodes by id when either side has no headings", () => {
    const diff = diffPlans(ids(1, { root: "Planned", h0: "Building" }), ids(2, { root: "Verified", h0: "Building", h1: "Built" }));
    expect(diff.matchedBy).toBe("ids");
    expect(kinds(diff.changes)).toEqual(["status root Planned -> Verified", "added h1"]);
    expect(diff.changes[0].txHash).toBe("root-v2");
    expect(diff.changes[1].txHash).toBe("h1-v2");
  });

  it("never reports a rename or move by id", () => {
    const diff = diffPlans(ids(1, { h0: "Built" }), ids(2, { h0: "Built" }));
    expect(diff.changes).toEqual([]);
  });

  it("reports a node missing from the newer side as dropped", () => {
    expect(kinds(diffPlans(ids(1, { h0: "Built" }), ids(2, {})).changes)).toEqual(["dropped h0"]);
  });
});

describe("summary", () => {
  it("counts every kind and what became Verified", () => {
    const diff = diffPlans(
      headings(1, "# A\n# B\n# Gone", { A: "Built", B: "Planned" }),
      headings(2, "# A\n# B\n# C\n# D\n# E\n# F", { A: "Verified", B: "Building", C: "Verified" }),
    );
    expect(diff.summary).toEqual({
      added: 4,
      dropped: 1,
      renamed: 0,
      moved: 0,
      statusChanged: 2,
      statusToVerified: 1,
      addedVerified: 1,
    });
    expect(formatSummary(diff.summary)).toBe("+4 nodes, −1, 2 moved to Verified, 1 other status change");
  });

  it("reads the example from the brief", () => {
    expect(
      formatSummary({ added: 4, dropped: 1, renamed: 0, moved: 0, statusChanged: 3, statusToVerified: 3, addedVerified: 0 }),
    ).toBe("+4 nodes, −1, 3 moved to Verified");
  });

  it("names renames and moves, and singular forms", () => {
    expect(
      formatSummary({ added: 1, dropped: 0, renamed: 2, moved: 1, statusChanged: 2, statusToVerified: 0, addedVerified: 0 }),
    ).toBe("+1 node, 2 renamed, 1 moved in the plan, 2 other status changes");
  });

  it("says No changes", () => {
    expect(formatSummary(summarizeChanges([]))).toBe("No changes");
  });
});
