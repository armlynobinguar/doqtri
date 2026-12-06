import { describe, expect, it } from "vitest";
import type { ChainDocument } from "@/lib/stellar/contract-client";
import type { ChainNodeEvent, DocumentHistory } from "@/lib/stellar/history";
import { DOC_ID, countNodes, progressLabel, summarize } from "@/lib/audit/summary";

const OWNER = "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H";
const DOC: ChainDocument = { version: 2, nodeCount: 3, contentHash: "ab".repeat(32), updatedAt: 1_792_843_200, owner: OWNER };

function node(nodeId: string, status: string): ChainNodeEvent {
  return {
    nodeId,
    status,
    tool: "",
    artifactRef: "",
    txHash: "c".repeat(64),
    closedAt: "2026-10-24T12:00:00Z",
    docVersion: 2,
    signer: OWNER,
    signerFrom: "call",
  };
}

function history(nodes: ChainNodeEvent[], extra: Partial<DocumentHistory> = {}): DocumentHistory {
  return {
    owner: OWNER,
    versions: [
      { version: 1, contentHash: "01".repeat(32), txHash: "1".repeat(64), closedAt: "2026-10-23T12:00:00Z", signer: OWNER, signerFrom: "call" },
      { version: 2, contentHash: DOC.contentHash, txHash: "2".repeat(64), closedAt: "2026-10-24T11:00:00Z", signer: OWNER, signerFrom: "call" },
    ],
    nodeEvents: nodes,
    nodes,
    ...extra,
  };
}

describe("countNodes", () => {
  it("counts each node's latest status once", () => {
    expect(countNodes(history([node("h0", "Verified"), node("h1", "Built"), node("h2", "Building"), node("h3", "Planned")]))).toEqual({
      total: 4,
      planned: 1,
      building: 1,
      built: 1,
      verified: 1,
    });
  });

  it("counts an unknown status as planned rather than dropping it", () => {
    expect(countNodes(history([node("h0", "Unknown")])).planned).toBe(1);
  });
});

describe("summarize", () => {
  it("names the transaction that anchored the current version", () => {
    const summary = summarize("doc-1", DOC, history([node("h0", "Verified")]), null, "testnet");
    expect(summary).toMatchObject({ state: "anchored", version: 2, txHash: "2".repeat(64), network: "testnet" });
    expect(summary.nodes?.verified).toBe(1);
  });

  it("carries the chain's sign-off count for the current version, null when unknown (DOQ-75)", () => {
    expect(summarize("doc-1", DOC, null, null, "testnet", 2).signedOffBy).toBe(2);
    expect(summarize("doc-1", DOC, null, null).signedOffBy).toBeNull();
  });

  it("counts the latest statuses the GitHub bot signed, and only those (DOQ-76)", () => {
    const BOT = "GBOT".padEnd(56, "X");
    const pr = "https://github.com/acme/rocket/pull/12";
    const bySelf = { ...node("h0", "Verified"), tool: "github-bot", artifactRef: pr, signer: BOT };
    const byOwner = { ...node("h1", "Verified"), tool: "github-bot", artifactRef: pr };
    expect(summarize("doc-1", DOC, history([bySelf, byOwner]), null, "testnet", null, BOT).autoVerified).toBe(1);
    expect(summarize("doc-1", DOC, history([bySelf]), null, "testnet", null, null).autoVerified).toBe(0);
  });

  it("names no transaction when the history is incomplete", () => {
    expect(summarize("doc-1", DOC, history([], { incomplete: true }), null).txHash).toBeNull();
  });

  it("has no counts when the history could not be read", () => {
    const summary = summarize("doc-1", DOC, null, null);
    expect(summary.nodes).toBeNull();
    expect(summary.txHash).toBeNull();
  });

  it("shows the title only from public labels", () => {
    expect(summarize("doc-1", DOC, null, null).title).toBeNull();
    expect(summarize("doc-1", DOC, null, new Map([["root", "  Q4 roadmap "]])).title).toBe("Q4 roadmap");
    expect(summarize("doc-1", DOC, null, new Map([["root", "   "]])).title).toBeNull();
  });
});

describe("progressLabel", () => {
  it("reads out verified of total", () => {
    expect(progressLabel({ total: 8, planned: 2, building: 1, built: 2, verified: 3 })).toBe("3 of 8 nodes verified");
    expect(progressLabel({ total: 1, planned: 0, building: 0, built: 0, verified: 1 })).toBe("1 of 1 node verified");
  });

  it("is null with nothing to count", () => {
    expect(progressLabel(null)).toBeNull();
    expect(progressLabel({ total: 0, planned: 0, building: 0, built: 0, verified: 0 })).toBeNull();
  });
});

describe("DOC_ID", () => {
  it("takes UUIDs and slugs, and nothing that could break out of a URL or markup", () => {
    expect(DOC_ID.test("1ddab12a-1b57-49c6-8a32-558ca51deeec")).toBe(true);
    expect(DOC_ID.test("demo_roadmap")).toBe(true);
    for (const bad of ["", "a/b", "a<b", "a b", "a\"b", "x".repeat(65)]) expect(DOC_ID.test(bad)).toBe(false);
  });
});
