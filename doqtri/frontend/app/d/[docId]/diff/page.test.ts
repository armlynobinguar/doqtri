import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChainNodeEvent, ChainVersion, DocumentHistory } from "@/lib/stellar/history";

/*
 * The plan vs shipped page (DOQ-73) with the ledger, Horizon and the public
 * headings mocked: which versions it compares, what it says when it cannot,
 * and that it reads statuses per version.
 */

const DOC = "84a0b0cf-e7d4-453d-a1bb-bf3e04a7738a";
const SIGNER = "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H";
const hash = (n: number) => n.toString(16).padStart(2, "0").repeat(32);
const tx = (n: number) => n.toString(16).padStart(64, "0");

const mocks = vi.hoisted(() => ({
  doc: null as unknown,
  readError: false,
  history: null as unknown,
  published: null as unknown,
  stored: new Map() as Map<number, unknown>,
  storedArgs: [] as unknown[],
  signed: new Map() as Map<number, string[]>,
}));

vi.mock("@/lib/signoff/progress", async (orig) => ({
  ...(await orig<object>()),
  loadSignedBy: async () => mocks.signed,
}));

vi.mock("@/lib/snapshots/public", () => ({
  loadPublicSnapshots: async (...args: unknown[]) => {
    mocks.storedArgs.push(args);
    return mocks.stored;
  },
}));

vi.mock("@/lib/stellar/contract-client", () => ({
  DoqtriRegistry: {
    readDocument: async () => {
      if (mocks.readError) throw new Error("rpc down");
      return mocks.doc;
    },
  },
}));

vi.mock("@/lib/stellar/history", () => ({
  getDocumentHistory: async () => mocks.history,
}));

vi.mock("@/lib/audit/public-headings", () => ({
  loadPublicMindmap: async () => mocks.published,
}));

function version(n: number): ChainVersion {
  return { version: n, contentHash: hash(n), txHash: tx(100 + n), closedAt: `2026-11-1${n}T06:00:00Z`, signer: SIGNER, signerFrom: "call" };
}

function node(nodeId: string, status: string, docVersion: number, n: number): ChainNodeEvent {
  return { nodeId, status, tool: "", artifactRef: "", txHash: tx(n), closedAt: "2026-11-14T06:00:00Z", docVersion, signer: SIGNER, signerFrom: "call" };
}

function historyOf(versions: number, events: ChainNodeEvent[], extra: Partial<DocumentHistory> = {}): DocumentHistory {
  return { owner: SIGNER, versions: Array.from({ length: versions }, (_, i) => version(i + 1)), nodeEvents: events, nodes: events, ...extra };
}

async function render(query: Record<string, string> = {}, docId = DOC): Promise<string> {
  const { default: DiffPage } = await import("./page");
  const tree = await DiffPage({ params: Promise.resolve({ docId }), searchParams: Promise.resolve(query) } as never);
  return renderToStaticMarkup(tree);
}

beforeEach(() => {
  mocks.readError = false;
  mocks.doc = { version: 3, nodeCount: 2, contentHash: hash(3), updatedAt: 1, owner: SIGNER };
  mocks.history = historyOf(3, [node("h0", "Building", 1, 1), node("h0", "Verified", 3, 2), node("h1", "Built", 3, 3)]);
  mocks.published = null;
  mocks.stored = new Map();
  mocks.storedArgs = [];
  mocks.signed = new Map();
});

describe("/d/[docId]/diff", () => {
  it("compares previous vs latest by default", async () => {
    const html = await render();
    expect(html).toMatch(/data-testid="diff-version-from"[\s\S]*?v2/);
    expect(html).toMatch(/data-testid="diff-version-to"[\s\S]*?v3/);
    expect(html).toContain("+1 node, 1 moved to Verified");
    expect(html).toContain(`href="/d/${DOC}/diff?from=v2&amp;to=v3"`);
  });

  it("compares the versions in the URL", async () => {
    const html = await render({ from: "v1", to: "v2" });
    expect(html).toContain("No changes");
  });

  it("says when it had to change the range", async () => {
    const html = await render({ from: "v7" });
    expect(html).toContain('data-testid="diff-notice"');
    expect(html).toContain("is not an anchored version");
  });

  it("links each version's anchoring transaction", async () => {
    const html = await render();
    expect(html).toContain(`https://stellar.expert/explorer/testnet/tx/${tx(102)}`);
    expect(html).toContain(`https://stellar.expert/explorer/testnet/tx/${tx(103)}`);
  });

  it("uses the owner's published headings for the latest version only", async () => {
    const { buildMindmap } = await import("@/lib/mindmap");
    mocks.published = buildMindmap("Roadmap", "# Design\n# Build");
    const html = await render();
    expect(html).toContain("Roadmap");
    expect(html).toContain("Headings of v3: published by the owner");
    expect(html).toContain("Headings of v2: not public");
  });

  it("will not compare an incomplete history, whose numbers could be wrong", async () => {
    mocks.history = historyOf(2, [], { incomplete: true });
    const html = await render();
    expect(html).toContain("Versions cannot be numbered");
    expect(html).not.toContain('data-testid="plan-diff"');
  });

  it("has nothing to compare with one version", async () => {
    mocks.history = historyOf(1, []);
    expect(await render()).toContain("Only one version");
  });

  it("says when history could not be read", async () => {
    mocks.history = null;
    expect(await render()).toContain("History unavailable");
  });

  it("tells apart not anchored, unreachable and a bad id", async () => {
    mocks.doc = null;
    expect(await render()).toContain("Not anchored");
    mocks.readError = true;
    expect(await render()).toContain("Ledger unreachable");
    expect(await render({}, "a<b")).toContain("Not a Doqtri document id");
  });

  it("loads stored copies of exactly the two versions it compares, with their on-chain hashes (DOQ-74)", async () => {
    await render({ from: "v1", to: "v3" });
    expect(mocks.storedArgs).toEqual([[DOC, [{ ...version(1) }, { ...version(3) }], ""]]);
  });

  it("compares headings of past versions from server-checked stored copies (DOQ-74)", async () => {
    const { headingNodesOf } = await import("@/lib/plan-diff/snapshot");
    mocks.stored = new Map([
      [1, { version: 1, kind: "headings", check: "verified", nodes: headingNodesOf("", "# Design"), source: "backfill" }],
      [2, { version: 2, kind: "headings", check: "verified", nodes: headingNodesOf("", "# Design\n# Build"), source: "anchor" }],
    ]);
    const html = await render({ from: "v1", to: "v2" });
    expect(html).toContain("Headings of v1: from Doqtri&#x27;s stored copy, verified against chain");
    expect(html).toContain("Headings of v2: from Doqtri&#x27;s stored copy, verified against chain");
    expect(html).not.toContain('data-testid="diff-by-id"');
    expect(html).toContain("Build");
  });

  it("never uses a stored copy that is a mismatch (DOQ-74)", async () => {
    mocks.stored = new Map([[2, { version: 2, kind: "headings", check: "mismatch", source: "anchor" }]]);
    const html = await render();
    expect(html).toContain('data-testid="stored-v2"');
    expect(html).toContain("Headings of v2: not public");
  });

  it("marks a version reviewers signed on DoqtriSignoff (DOQ-75)", async () => {
    mocks.signed = new Map([[3, [SIGNER, "GB".padEnd(56, "B")]]]);
    const html = await render();
    expect(html).toMatch(/data-testid="diff-version-to"[\s\S]*?Signed off by 2/);
    expect(html).not.toMatch(/data-testid="diff-version-from"[^]*?diff-version-signed[^]*?data-testid="diff-version-to"/);
  });

  it("asks for no stored copies when it can't compare", async () => {
    mocks.history = historyOf(1, []);
    await render();
    expect(mocks.storedArgs).toEqual([]);
  });
});
