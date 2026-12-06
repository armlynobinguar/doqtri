import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AnchoredSummary, AuditSummary } from "@/lib/audit/summary";

/*
 * The embeddable proof card (DOQ-72), rendered to static markup with its
 * summary loader mocked: what it shows per state, its theme, and that it
 * says no more than the audit page.
 */

const DOC = "1ddab12a-1b57-49c6-8a32-558ca51deeec";
const TX = "57d14b52fcde4d6ea159ddf472be43d94e45d60c9d5a08cbe31f703e3e32dc6a";

const mocks = vi.hoisted(() => ({ summary: null as AuditSummary | null }));

vi.mock("@/lib/audit/summary", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/audit/summary")>()),
  loadAuditSummary: async () => mocks.summary,
}));

const { default: EmbedPage, generateMetadata } = await import("./page");

function anchored(extra: Partial<AnchoredSummary> = {}): AnchoredSummary {
  return {
    state: "anchored",
    docId: DOC,
    network: "testnet",
    version: 4,
    contentHash: "ab".repeat(32),
    updatedAt: 1_792_843_200,
    txHash: TX,
    title: null,
    nodes: { total: 8, verified: 3, built: 2, building: 1, planned: 2 },
    signedOffBy: null,
    autoVerified: 0,
    ...extra,
  };
}

async function render(query: Record<string, string> = {}): Promise<string> {
  const element = await EmbedPage({
    params: Promise.resolve({ docId: DOC }),
    searchParams: Promise.resolve(query),
  } as Parameters<typeof EmbedPage>[0]);
  return renderToStaticMarkup(element);
}

beforeEach(() => {
  mocks.summary = anchored();
});

describe("the embed card", () => {
  it("shows the version, the time, the progress and the network", async () => {
    const html = await render();
    expect(html).toContain("v4");
    expect(html).toContain("anchored");
    expect(html).toContain("UTC");
    expect(html).toContain("3 of 8 nodes verified");
    expect(html).toContain("Planned vs shipped");
    expect(html).toContain("Stellar Testnet");
  });

  it("links a short tx hash to stellar.expert and the audit page, in a new tab", async () => {
    const html = await render();
    expect(html).toContain(`href="https://stellar.expert/explorer/testnet/tx/${TX}"`);
    expect(html).toContain(">57d14b…32dc6a</a>");
    expect(html).toContain(`href="/d/${DOC}"`);
    expect(html).toContain("Open audit page");
    expect(html).not.toMatch(/target="_self"|target="_parent"|target="_top"/);
    expect(html.match(/target="_blank"/g)?.length).toBe(3);
  });

  it("says Signed off by N when reviewers signed this version on-chain (DOQ-75)", async () => {
    mocks.summary = anchored({ signedOffBy: 2 });
    expect(await render()).toMatch(/data-testid="embed-signed-off">[^<]*· Signed off by 2/);
    mocks.summary = anchored({ signedOffBy: 0 });
    expect(await render()).not.toContain("embed-signed-off");
  });

  it("shows the hash instead when no transaction was found", async () => {
    mocks.summary = anchored({ txHash: null });
    const html = await render();
    expect(html).toContain("sha256 ababab…ababab");
    expect(html).not.toContain("stellar.expert");
  });

  it("names the note only when its headings are public", async () => {
    expect(await render()).toContain("Anchored document");
    mocks.summary = anchored({ title: "Q4 roadmap" });
    const html = await render();
    expect(html).toContain("Q4 roadmap");
    expect(html).not.toContain("Anchored document");
  });

  it("follows ?theme=, dark by default", async () => {
    expect(await render()).toContain('data-theme="dark"');
    expect(await render({ theme: "light" })).toContain('data-theme="light"');
    expect(await render({ theme: "neon" })).toContain('data-theme="dark"');
  });

  it("says when statuses could not be read, rather than showing an empty bar", async () => {
    mocks.summary = anchored({ nodes: null });
    const html = await render();
    expect(html).toContain("could not be read");
    expect(html).not.toContain("Planned vs shipped:");
  });

  it("shows each state that is not anchored", async () => {
    mocks.summary = { state: "not-anchored", docId: DOC };
    expect(await render()).toContain("Not anchored");
    mocks.summary = { state: "unreachable", docId: DOC };
    expect(await render()).toContain("Ledger unreachable");
    mocks.summary = { state: "invalid", docId: "x" };
    const invalid = await render();
    expect(invalid).toContain("Not a Doqtri document");
    expect(invalid).not.toContain("Open audit page");
  });
});

describe("the embed card's metadata", () => {
  it("is not indexed and points oEmbed consumers at /api/oembed", async () => {
    const metadata = await generateMetadata({ params: Promise.resolve({ docId: DOC }) } as Parameters<typeof generateMetadata>[0]);
    expect(metadata.robots).toEqual({ index: false, follow: false });
    const oembed = (metadata.alternates?.types as Record<string, string>)["application/json+oembed"];
    expect(oembed).toMatch(/\/api\/oembed\?url=.*%2Fembed%2Fd%2F1ddab12a-1b57-49c6-8a32-558ca51deeec&format=json$/);
  });
});
