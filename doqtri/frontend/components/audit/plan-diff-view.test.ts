import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { headingSourceOf, PlanDiffView, readCopy, snapshotState, type DiffSide } from "@/components/audit/plan-diff-view";
import { checkSnapshotText } from "@/lib/snapshots/check";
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

describe("PlanDiffView with Doqtri's stored copies (DOQ-74)", () => {
  const V5 = "# Design\n# Build";
  const V6 = "# Design\n# Build\n# Launch";

  it("uses server-checked headings on both sides and compares by heading, labelled as such", () => {
    const html = render(
      { ...FROM, snapshot: { version: 5, kind: "headings", check: "verified", nodes: headingNodesOf("Roadmap", V5), source: "backfill" } },
      { ...TO, snapshot: { version: 6, kind: "headings", check: "verified", nodes: headingNodesOf("Roadmap", V6), source: "anchor" } },
      "Roadmap",
    );
    expect(html).not.toContain('data-testid="diff-by-id"');
    expect(html).toContain("verified against chain by Doqtri&#x27;s server");
    expect(html).toContain("Launch");
    // The row labels stay as they were: heading changes come from hash-matched text.
    expect(html).toContain('data-testid="change-source">hash-matched text<');
  });

  it("never uses a server mismatch, and says so", () => {
    const html = render(
      { ...FROM, snapshot: { version: 5, kind: "headings", check: "mismatch", source: "anchor" } },
      TO,
    );
    expect(html).toContain('data-testid="stored-v5"');
    expect(html).toContain("does not hash to v5&#x27;s anchored hash, so it was not used");
    expect(html).toContain("Headings of v5: not public");
    expect(html).toContain('data-testid="diff-by-id"');
  });

  it("shows published text as being checked until this browser has hashed it", () => {
    const html = render({ ...FROM, snapshot: { version: 5, kind: "text", markdown: V5, source: "anchor" } }, TO);
    expect(html).toContain("Checking Doqtri&#x27;s stored copy of v5 against the chain in your browser");
    expect(html).toContain("Headings of v5: not public");
  });
});

describe("PlanDiffView and the GitHub bot (DOQ-76)", () => {
  const BOT = "GBOTXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXA";
  const PR = "https://github.com/acme/rocket/pull/12";
  const botState = (signer: string): [string, ChainNodeState][] => [
    ["root", { status: "Built", txHash: TX(1), closedAt: "2026-11-14T06:00:00Z", docVersion: 1, tool: "", artifactRef: "" }],
    ["h1", { status: "Verified", txHash: TX(9), closedAt: "2026-11-14T06:00:00Z", docVersion: 6, tool: "github-bot", artifactRef: PR, signer }],
  ];

  it("labels a status change the bot signed, with the PR and its checks", () => {
    const html = renderToStaticMarkup(createElement(PlanDiffView, { from: FROM, to: { ...TO, state: botState(BOT) }, title: null, bot: BOT }));
    expect(html).toContain('data-testid="change-auto-verified"');
    expect(html).toContain("auto-verified by GitHub (bot GBOT…XXXA)");
    expect(html).toContain(`href="${PR}/checks"`);
  });

  it("does not label one signed by anyone else, whatever its tool says", () => {
    const html = renderToStaticMarkup(
      createElement(PlanDiffView, { from: FROM, to: { ...TO, state: botState("GOTHER".padEnd(56, "X")) }, title: null, bot: BOT }),
    );
    expect(html).not.toContain("change-auto-verified");
  });
});

describe("headingSourceOf", () => {
  const nodes = headingNodesOf("P", "# A");
  const text = { version: 5, kind: "text" as const, markdown: "# A\n# B", source: "anchor" as const };

  it("prefers the viewer's copy, then a verified stored copy, then the published note", () => {
    const published = headingNodesOf("P", "# Published");
    expect(headingSourceOf({ published, snapshot: text }, { copy: nodes, textCheck: "verified", title: "P" }).source).toBe("copy");
    expect(headingSourceOf({ published, snapshot: text }, { textCheck: "verified", title: "P" }).source).toBe("snapshot-browser");
    expect(headingSourceOf({ published, snapshot: null }, { title: "P" }).source).toBe("published");
  });

  it("reads a verified text's headings with the page's title as the root", () => {
    const picked = headingSourceOf({ published: null, snapshot: text }, { textCheck: "verified", title: "Plan" });
    expect(picked.nodes?.map((n) => n.label)).toEqual(["Plan", "A", "B"]);
  });

  it("never uses a stored copy that is a mismatch or still being checked", () => {
    for (const textCheck of ["mismatch", "checking", undefined] as const) {
      expect(headingSourceOf({ published: null, snapshot: text }, { textCheck, title: "P" })).toEqual({ source: null, nodes: null });
    }
    const mismatch = { version: 5, kind: "headings" as const, check: "mismatch" as const, source: "anchor" as const };
    expect(headingSourceOf({ published: null, snapshot: mismatch }, { title: "P" }).source).toBeNull();
  });

  it("falls back to the published note when the stored copy is a mismatch", () => {
    const published = headingNodesOf("P", "# Published");
    expect(headingSourceOf({ published, snapshot: text }, { textCheck: "mismatch", title: "P" })).toEqual({
      source: "published",
      nodes: published,
    });
  });
});

describe("snapshotState", () => {
  it("is the server's check for headings, this browser's for text, and null without a stored copy", () => {
    expect(snapshotState({ snapshot: null }, undefined)).toBeNull();
    expect(snapshotState({ snapshot: { version: 1, kind: "headings", check: "mismatch", source: "anchor" } }, undefined)).toBe("mismatch");
    const text = { version: 1, kind: "text" as const, markdown: "", source: "anchor" as const };
    expect(snapshotState({ snapshot: text }, undefined)).toBe("checking");
    expect(snapshotState({ snapshot: text }, "verified")).toBe("verified");
  });
});

describe("the browser check a published stored copy goes through", () => {
  it("verifies text whose hash is the version's, and marks one changed byte a mismatch", async () => {
    const markdown = "# Design\n# Build";
    const hash = await sha256Hex(markdown);
    expect((await checkSnapshotText(markdown, hash)).state).toBe("verified");
    expect((await checkSnapshotText(`${markdown}.`, hash)).state).toBe("mismatch");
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
