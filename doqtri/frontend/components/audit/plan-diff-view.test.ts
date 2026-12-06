import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PlanDiffView, readCopy, type DiffSide } from "@/components/audit/plan-diff-view";
import { changeSource } from "@/components/audit/plan-diff-list";
import type { ChainNodeState } from "@/lib/plan-diff/chain-state";
import { diffPlans } from "@/lib/plan-diff/diff";
import { headingNodesOf } from "@/lib/plan-diff/snapshot";
import { sha256Hex } from "@/lib/stellar/hash";

/*
 * The diff view (DOQ-73), server-rendered: what it shows from the ledger
 * alone, with published headings, and how a viewer's copy is checked.
 */

const TX = (n: number) => n.toString(16).padStart(64, "0");

function state(entries: Record<string, [string, number]>): [string, ChainNodeState][] {
  return Object.entries(entries).map(([id, [status, tx]]) => [
    id,
    { status, txHash: TX(tx), closedAt: "2026-11-14T06:00:00Z", docVersion: 1, tool: "", artifactRef: "" },
  ]);
}

const FROM: DiffSide = { version: 5, contentHash: "aa".repeat(32), txHash: TX(50), state: state({ root: ["Built", 1] }), published: null };
const TO: DiffSide = {
  version: 6,
  contentHash: "bb".repeat(32),
  txHash: TX(60),
  state: state({ root: ["Planned", 2], h1: ["Built", 3] }),
  published: null,
};

function render(from: DiffSide, to: DiffSide, title: string | null = null) {
  return renderToStaticMarkup(createElement(PlanDiffView, { from, to, title }));
}

describe("PlanDiffView from the ledger alone", () => {
  const html = render(FROM, TO);

  it("compares nodes by id and says why", () => {
    expect(html).toContain('data-testid="diff-by-id"');
    expect(html).toContain("+1 node, 1 other status change");
  });

  it("links each change to its transaction on stellar.expert for this network", () => {
    expect(html).toContain(`href="https://stellar.expert/explorer/testnet/tx/${TX(2)}"`);
    expect(html).toContain(`href="https://stellar.expert/explorer/testnet/tx/${TX(3)}"`);
  });

  it("marks every change as on-chain and both sides as without headings", () => {
    expect(html.match(/data-testid="change-source">on-chain</g)?.length).toBe(2);
    expect(html).toContain("Headings of v5: not public");
    expect(html).toContain("Headings of v6: not public");
  });

  it("offers to compare headings from copies of both versions", () => {
    expect(html).toContain('data-testid="copy-input-v5"');
    expect(html).toContain('data-testid="copy-input-v6"');
    expect(html).toContain("Nothing is uploaded");
  });
});

describe("PlanDiffView with the owner's published headings", () => {
  it("labels the latest version's nodes, and still compares by id with only one side's headings", () => {
    const html = render(FROM, { ...TO, published: headingNodesOf("Roadmap", "# Design\n# Build") }, "Roadmap");
    expect(html).toContain("published by the owner");
    expect(html).toContain("Roadmap (title)");
    expect(html).toContain("Build");
    expect(html).toContain('data-testid="diff-by-id"');
  });
});

describe("readCopy", () => {
  it("uses a copy whose hash is the version's, and reads its headings", async () => {
    const markdown = "# Design\n## Wireframes\n# Build";
    const side = { version: 2, contentHash: await sha256Hex(markdown) };
    const result = await readCopy(new TextEncoder().encode(markdown), side, "Plan");
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.nodes.map((n) => n.label)).toEqual(["Plan", "Design", "Wireframes", "Build"]);
  });

  it("refuses a copy that differs by a single byte", async () => {
    const side = { version: 2, contentHash: await sha256Hex("# Design\n") };
    const result = await readCopy(new TextEncoder().encode("# Design"), side, null);
    expect(result).toEqual({ ok: false, message: "does not match v2's anchored hash, so it was not used." });
  });
});

describe("changeSource", () => {
  it("is on-chain for statuses, and hash-matched text for heading changes", () => {
    const from = { version: 1, txHash: null, headings: true, nodes: headingNodesOf("P", "# A") };
    const to = { version: 2, txHash: null, headings: true, nodes: headingNodesOf("P", "# A\n# B") };
    const diff = diffPlans(from, to);
    expect(diff.changes.map((c) => changeSource(c, diff.matchedBy))).toEqual(["hash-matched text"]);
    expect(changeSource({ kind: "status", from: from.nodes[1], to: to.nodes[1], txHash: null }, "headings")).toBe("on-chain");
  });
});
