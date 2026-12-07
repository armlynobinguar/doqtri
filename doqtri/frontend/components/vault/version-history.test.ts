import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { hasVersionHistory, VersionHistory } from "@/components/vault/version-history";
import type { DocumentHistory } from "@/lib/stellar/history";

/*
 * The ship panel's version history with a paid write the relay answered 202
 * for (DOQ-5). Rendered to static markup, since the unit tests run in Node
 * without a DOM.
 */

const v1 = {
  version: 1,
  contentHash: "11".repeat(32),
  txHash: "aa".repeat(32),
  closedAt: "2026-11-01T11:00:00Z",
  signer: null,
  signerFrom: "owner" as const,
};
const sent = { txHash: "bb".repeat(32), fn: "update_document", createdAt: "2026-11-01T11:59:30Z" };
const base: DocumentHistory = { owner: "C" + "A".repeat(55), versions: [v1], nodeEvents: [], nodes: [] };

const render = (history: DocumentHistory) => renderToStaticMarkup(createElement(VersionHistory, { history }));

describe("VersionHistory", () => {
  it("shows a Pending badge, linked to its transaction, for a write no ledger has yet", () => {
    const html = render({ ...base, pending: [sent] });
    expect(html).toContain('data-testid="version-pending"');
    expect(html).toContain("Pending");
    expect(html).toContain(sent.txHash);
    expect(html).toContain("Version history (1, 1 pending)");
  });

  it("shows no badge once the write is confirmed: it is a version like any other", () => {
    const html = render({ ...base, versions: [v1, { ...v1, version: 2, txHash: sent.txHash }] });
    expect(html).not.toContain("version-pending");
    expect(html).not.toContain("Pending");
    expect(html).toContain("v2");
    expect(html).toContain("Version history (2)");
  });

  it("is shown for a note the ledger doesn't have yet, whose first anchor is pending", () => {
    // What the ship panel passes when get_document is null (readPendingWrites).
    const first = { versions: [], pending: [{ ...sent, fn: "register_document" }] };
    expect(hasVersionHistory(first)).toBe(true);
    const html = renderToStaticMarkup(createElement(VersionHistory, { history: first }));
    expect(html).toContain('data-testid="version-pending"');
    expect(html).toContain("Version history (0, 1 pending)");
    expect(hasVersionHistory({ versions: [] })).toBe(false);
    expect(hasVersionHistory(null)).toBe(false);
  });

  it("lists only pending writes that make a version, not a pending node status", () => {
    const node = { txHash: "cc".repeat(32), fn: "set_node_status", createdAt: sent.createdAt };
    const html = render({ ...base, pending: [node] });
    expect(html).not.toContain("version-pending");
    expect(html).toContain("Version history (1)");
    expect(hasVersionHistory({ versions: [], pending: [node] })).toBe(false);
  });
});

describe("VersionHistory's link to plan vs shipped (DOQ-73)", () => {
  const two = { ...base, versions: [v1, { ...v1, version: 2, txHash: "cc".repeat(32) }] };
  const withLink = (history: DocumentHistory) =>
    renderToStaticMarkup(createElement(VersionHistory, { history, compareHref: "/d/doc-1/diff" }));

  it("offers Compare versions once there are two versions", () => {
    expect(withLink(two)).toContain('href="/d/doc-1/diff"');
  });

  it("offers nothing with one version, or without a link", () => {
    expect(withLink(base)).not.toContain("compare-versions");
    expect(render(two)).not.toContain("compare-versions");
  });
});

describe("VersionHistory's stored text (DOQ-74)", () => {
  const two = { ...base, versions: [v1, { ...v1, version: 2, txHash: "cc".repeat(32) }] };
  const show = (props: Partial<Parameters<typeof VersionHistory>[0]>) =>
    renderToStaticMarkup(createElement(VersionHistory, { history: two, ...props }));

  it("marks versions whose text is stored", () => {
    const html = show({ stored: [{ version: 2, source: "anchor" }] });
    expect(html).toMatch(/data-testid="version-v2"[\s\S]*?version-text-stored/);
    expect(html).not.toMatch(/data-testid="version-v1"[^]*?version-text-stored/);
  });

  it("offers add .md on the others, to editors only", () => {
    const html = show({ stored: [{ version: 2, source: "anchor" }], onAddCopy: () => undefined });
    expect(html).toContain('data-testid="version-add-copy-v1"');
    expect(html).not.toContain('data-testid="version-add-copy-v2"');
    expect(show({ stored: [] })).toContain("no text");
    expect(show({ stored: [] })).not.toContain("version-add-copy");
  });

  it("shows no markers when what is stored is unknown", () => {
    const html = show({ stored: null, onAddCopy: () => undefined });
    expect(html).not.toContain("version-text-stored");
    expect(html).not.toContain("version-add-copy");
    expect(html).not.toContain("no text");
  });
});
