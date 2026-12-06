import { describe, expect, it } from "vitest";
import type { ChainNodeEvent } from "@/lib/stellar/history";
import { chainStateAt, comparableVersions } from "@/lib/plan-diff/chain-state";
import { buildSnapshots, compareNodeIds, headingNodesOf, unplacedStatuses } from "@/lib/plan-diff/snapshot";

const SIGNER = "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H";

function event(nodeId: string, status: string, docVersion: number, tx: string): ChainNodeEvent {
  return {
    nodeId,
    status,
    tool: "",
    artifactRef: "",
    txHash: tx,
    closedAt: "2026-10-24T12:00:00Z",
    docVersion,
    signer: SIGNER,
    signerFrom: "call",
  };
}

const EVENTS = [
  event("h0", "Building", 1, "t1"),
  event("h1", "Planned", 1, "t2"),
  event("h0", "Built", 2, "t3"),
  event("root", "Verified", 3, "t4"),
  event("h0", "Verified", 3, "t5"),
];

describe("chainStateAt", () => {
  it("is each node's latest status written while that version or an earlier one was current", () => {
    const v1 = chainStateAt(EVENTS, 1);
    expect([...v1.entries()].map(([id, s]) => [id, s.status, s.txHash])).toEqual([
      ["h0", "Building", "t1"],
      ["h1", "Planned", "t2"],
    ]);
    const v2 = chainStateAt(EVENTS, 2);
    expect(v2.get("h0")).toMatchObject({ status: "Built", txHash: "t3", docVersion: 2 });
    const v3 = chainStateAt(EVENTS, 3);
    expect(v3.get("h0")?.status).toBe("Verified");
    expect(v3.get("root")?.status).toBe("Verified");
  });

  it("is empty before any status was written", () => {
    expect(chainStateAt(EVENTS, 0).size).toBe(0);
  });
});

describe("comparableVersions", () => {
  const v = (version: number) => ({ version, contentHash: "", txHash: `v${version}`, closedAt: "", signer: null, signerFrom: "owner" as const });

  it("lists versions oldest first", () => {
    expect(comparableVersions({ versions: [v(2), v(1), v(3)] }).map((x) => x.version)).toEqual([1, 2, 3]);
  });

  it("offers none for an incomplete or unread history, whose numbers could be wrong", () => {
    expect(comparableVersions({ versions: [v(1), v(2)], incomplete: true })).toEqual([]);
    expect(comparableVersions(null)).toEqual([]);
  });
});

describe("headingNodesOf", () => {
  it("gives each heading its id, depth, parent and ancestors' labels", () => {
    const nodes = headingNodesOf("Roadmap", "# Backend\n## [[Billing]] API\n### Invoices\n# Frontend");
    expect(nodes.map(({ id, label, depth, parentId, path }) => ({ id, label, depth, parentId, path }))).toEqual([
      { id: "root", label: "Roadmap", depth: 0, parentId: undefined, path: [] },
      { id: "h0", label: "Backend", depth: 1, parentId: "root", path: [] },
      { id: "h1", label: "Billing API", depth: 2, parentId: "h0", path: ["Backend"] },
      { id: "h2", label: "Invoices", depth: 3, parentId: "h1", path: ["Backend", "Billing API"] },
      { id: "h3", label: "Frontend", depth: 1, parentId: "root", path: [] },
    ]);
  });
});

describe("compareNodeIds", () => {
  it("puts root first and orders headings by number, not as text", () => {
    expect(["h10", "custom", "h2", "root", "h1"].sort(compareNodeIds)).toEqual(["root", "h1", "h2", "h10", "custom"]);
  });
});

describe("buildSnapshots", () => {
  const headings = headingNodesOf("Plan", "# A\n# B");

  it("uses headings, with ledger statuses, when both versions' headings are known", () => {
    const { from, to } = buildSnapshots(
      { version: 1, txHash: "v1", state: chainStateAt(EVENTS, 1), headings },
      { version: 3, txHash: "v3", state: chainStateAt(EVENTS, 3), headings },
    );
    expect(from.headings && to.headings).toBe(true);
    expect(to.nodes.map((n) => [n.id, n.label, n.status])).toEqual([
      ["root", "Plan", "Verified"],
      ["h0", "A", "Verified"],
      ["h1", "B", "Planned"],
    ]);
    expect(from.nodes.find((n) => n.id === "root")?.status).toBeNull();
  });

  it("uses only the ledger's nodes when a side's headings are unknown, labelling the side that has them", () => {
    const { from, to } = buildSnapshots(
      { version: 1, txHash: "v1", state: chainStateAt(EVENTS, 1) },
      { version: 3, txHash: "v3", state: chainStateAt(EVENTS, 3), headings },
    );
    expect(from.headings || to.headings).toBe(false);
    expect(from.nodes.map((n) => [n.id, n.label])).toEqual([
      ["h0", undefined],
      ["h1", undefined],
    ]);
    expect(to.nodes.map((n) => [n.id, n.label, n.statusTx])).toEqual([
      ["root", "Plan", "t4"],
      ["h0", "A", "t5"],
      ["h1", "B", "t2"],
    ]);
  });
});

describe("unplacedStatuses", () => {
  it("lists ledger statuses on ids this version's headings do not have", () => {
    const state = chainStateAt([event("h0", "Built", 1, "a"), event("h7", "Built", 1, "b")], 1);
    expect(unplacedStatuses({ version: 1, txHash: null, state, headings: headingNodesOf("P", "# A") })).toEqual(["h7"]);
    expect(unplacedStatuses({ version: 1, txHash: null, state })).toEqual([]);
  });
});
