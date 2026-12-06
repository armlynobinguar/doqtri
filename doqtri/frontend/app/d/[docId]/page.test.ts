import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChainNodeEvent, DocumentHistory } from "@/lib/stellar/history";

/*
 * The public audit page with and without NEXT_PUBLIC_QDIT_INTEGRATION
 * (WP-3.1). The ledger, Horizon and Supabase are fakes; the page renders to
 * static markup. With the flag unset the page reads nothing new and renders
 * exactly what it did before; with it on, the only change is the receipts
 * section.
 */

const DOC = "30000000-0000-4000-8000-000000000001";
const CONTRACT = "CBP3NKXCRUSOJLLUXDF5AIRNPAC6IL7TFJ2KCNL5A2GTKC2MB7M4OHVG";
const REF = `qdit:testnet:${CONTRACT}:3f6c2a1e-8b4d-4c7e-9a10-2d5b7e9f1c34/c92f5018-7b3d-4ea4-9f60-1d8b0c4e3f72@v2`;
const SIGNER = "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H";
const HASH = "ab".repeat(32);

const PROJECT = "3f6c2a1e-8b4d-4c7e-9a10-2d5b7e9f1c34";
const MILESTONE = "c92f5018-7b3d-4ea4-9f60-1d8b0c4e3f72";
/** The note's doc_project_links row: linked to PROJECT, whose milestone_proof is CONTRACT on testnet. */
const LINK_ROW = { project_id: PROJECT, project_slug: "soroban-payroll", chain_network: "testnet", chain_contract_id: CONTRACT };

const mocks = vi.hoisted(() => ({
  readNode: vi.fn(),
  readMilestoneRecord: vi.fn(),
  from: vi.fn(),
  history: null as unknown,
  /** The note's doc_project_links row, or null. */
  projectLink: null as Record<string, string | null> | null,
  /** The note's qdit node_links rows. */
  nodeLinks: [] as { node_id: string }[],
}));

vi.mock("@/lib/stellar/contract-client", () => ({
  DoqtriRegistry: {
    readDocument: async () => ({ owner: SIGNER, contentHash: HASH, version: 3, updatedAt: 1_792_843_200 }),
    readNode: mocks.readNode,
  },
}));

vi.mock("@/lib/stellar/history", () => ({
  getDocumentHistory: async () => mocks.history,
  getDocumentTtl: async () => null,
}));

// Like the real one: throws when the service-role key is missing.
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseAdminClient: () => {
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set.");
    return { rpc: async () => ({ data: [], error: null }), from: mocks.from };
  },
}));

vi.mock("@/lib/integrations/qdit-chain", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/integrations/qdit-chain")>()),
  readMilestoneRecord: mocks.readMilestoneRecord,
}));

function nodeEvent(nodeId: string, tool: string, artifactRef: string, n: number): ChainNodeEvent {
  return {
    nodeId,
    status: "Verified",
    tool,
    artifactRef,
    txHash: n.toString(16).padStart(64, "0"),
    closedAt: "2026-10-24T12:00:00Z",
    docVersion: 3,
    signer: SIGNER,
    signerFrom: "call",
  };
}

function historyWith(nodes: ChainNodeEvent[]): DocumentHistory {
  return {
    owner: SIGNER,
    versions: [{ version: 3, contentHash: HASH, txHash: "f".repeat(64), closedAt: "2026-10-24T11:00:00Z", signer: SIGNER, signerFrom: "call" }],
    nodeEvents: nodes,
    nodes,
  };
}

/** A documents query (publish_headings off), the approvals query, the note's project link and its qdit node links. */
function table(name: string) {
  const rows = name === "qdit_milestone_approvals" ? [] : name === "doc_project_links" ? mocks.projectLink : null;
  const query = {
    select: () => query,
    eq: () => query,
    in: async () => ({ data: rows, error: null }),
    maybeSingle: async () => ({ data: rows, error: null }),
    // node_links is read as a list, by awaiting the query itself.
    then: (resolve: (value: unknown) => void) =>
      resolve({ data: name === "node_links" ? mocks.nodeLinks : rows, error: null }),
  };
  return query;
}

async function render(): Promise<string> {
  const { default: AuditPage } = await import("./page");
  const tree = await AuditPage({ params: Promise.resolve({ docId: DOC }) } as never);
  return renderToStaticMarkup(tree);
}

const RECEIPTS_SECTION = /<section class="grid gap-3" data-testid="qdit-receipts">[\s\S]*?<\/section>/;

beforeEach(() => {
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service-role-key");
  vi.stubEnv("QDIT_API_BASE_URL", "");
  mocks.projectLink = LINK_ROW;
  mocks.nodeLinks = [{ node_id: "h2" }];
  mocks.history = historyWith([nodeEvent("h1", "github", "github:acme/app#4", 1), nodeEvent("h2", "qdit", REF, 2)]);
  mocks.readNode.mockReset().mockImplementation(async (_doc: string, nodeId: string) => {
    const e = (mocks.history as DocumentHistory).nodes.find((n) => n.nodeId === nodeId);
    return e ? { status: e.status, tool: e.tool, artifactRef: e.artifactRef, updatedAt: 1 } : null;
  });
  mocks.readMilestoneRecord.mockReset().mockResolvedValue({
    ledger: 5000,
    record: { status: "Approved", version: 2, proofHash: HASH, submitter: SIGNER, timestamp: 1 },
  });
  mocks.from.mockReset().mockImplementation(table);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("/d/[docId] and NEXT_PUBLIC_QDIT_INTEGRATION", () => {
  it("unset: no receipts, and nothing qdit-related is read", async () => {
    vi.stubEnv("NEXT_PUBLIC_QDIT_INTEGRATION", "");
    const html = await render();
    expect(html).toContain("Build status");
    expect(html).not.toContain("qdit receipts");
    expect(html).not.toContain('data-testid="qdit-receipts"');
    expect(mocks.readNode).not.toHaveBeenCalled();
    expect(mocks.readMilestoneRecord).not.toHaveBeenCalled();
    expect(mocks.from.mock.calls.map(([name]) => name)).not.toContain("qdit_milestone_approvals");
  });

  it("unset, with qdit configured and the note linked: still nothing read, no qdit page asked for", async () => {
    vi.stubEnv("NEXT_PUBLIC_QDIT_INTEGRATION", "");
    vi.stubEnv("QDIT_API_BASE_URL", "https://qdit.example/api/v1");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const html = await render();
    expect(html).not.toContain('data-testid="qdit-receipts"');
    expect(html).not.toContain("qdit.example");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.from.mock.calls.map(([name]) => name)).not.toContain("doc_project_links");
  });

  it("on: the receipts section is the only change to the page", async () => {
    vi.stubEnv("NEXT_PUBLIC_QDIT_INTEGRATION", "");
    const off = await render();
    vi.stubEnv("NEXT_PUBLIC_QDIT_INTEGRATION", "1");
    const on = await render();
    expect(on).toMatch(RECEIPTS_SECTION);
    expect(on).toContain("Approved on chain");
    // Fact 2 as the contract returned it.
    expect(on.match(RECEIPTS_SECTION)![0]).toContain(HASH);
    expect(on.replace(RECEIPTS_SECTION, "")).toBe(off);
    expect(mocks.readNode).toHaveBeenCalledTimes(1);
    expect(mocks.readNode).toHaveBeenCalledWith(DOC, "h2");
  });

  it("on, with no heading signed from qdit: the page is unchanged", async () => {
    mocks.history = historyWith([nodeEvent("h1", "github", "github:acme/app#4", 1)]);
    vi.stubEnv("NEXT_PUBLIC_QDIT_INTEGRATION", "");
    const off = await render();
    vi.stubEnv("NEXT_PUBLIC_QDIT_INTEGRATION", "1");
    expect(await render()).toBe(off);
    expect(mocks.readMilestoneRecord).not.toHaveBeenCalled();
  });

  it("on, with the approval store failing: only the approval link is lost", async () => {
    vi.stubEnv("NEXT_PUBLIC_QDIT_INTEGRATION", "");
    const off = await render();
    vi.stubEnv("NEXT_PUBLIC_QDIT_INTEGRATION", "1");
    mocks.from.mockImplementation((name: string) => {
      if (name === "qdit_milestone_approvals") throw new Error("no admin client");
      return table(name);
    });
    const on = await render();
    expect(on).toContain('data-testid="approval-unrecorded"');
    expect(on.replace(RECEIPTS_SECTION, "")).toBe(off);
  });

  it("on, without the service-role key: the page still renders; the receipt is not checked, never approved", async () => {
    vi.stubEnv("NEXT_PUBLIC_QDIT_INTEGRATION", "1");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    const html = await render();
    expect(html).toContain("Build status");
    expect(html).toMatch(RECEIPTS_SECTION);
    expect(html).toContain('data-state="unreachable"');
    expect(html).not.toContain("Approved on chain");
    // Without the link row there is no contract to trust, so none is asked.
    expect(mocks.readMilestoneRecord).not.toHaveBeenCalled();
  });

  it("on, with a record naming a contract other than the linked project's: unverified, and that contract is not asked", async () => {
    vi.stubEnv("NEXT_PUBLIC_QDIT_INTEGRATION", "1");
    const lookalike = "CAAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQC526";
    const forged = REF.replace(CONTRACT, lookalike);
    mocks.history = historyWith([nodeEvent("h2", "qdit", forged, 2)]);
    const html = await render();
    const section = html.match(RECEIPTS_SECTION)![0];
    expect(section).toContain('data-testid="receipt-link-mismatch"');
    expect(section).not.toContain("Approved on chain");
    expect(mocks.readMilestoneRecord).not.toHaveBeenCalled();
    // Nothing from the link row shows: not the registered contract, not the slug.
    expect(section).not.toContain(CONTRACT);
    expect(html).not.toContain("soroban-payroll");
  });

  it("on, with the ref's network differing from the linked project's chain: unverified", async () => {
    vi.stubEnv("NEXT_PUBLIC_QDIT_INTEGRATION", "1");
    mocks.projectLink = { ...LINK_ROW, chain_network: "mainnet" };
    const html = await render();
    expect(html).toContain('data-testid="receipt-link-mismatch"');
    expect(html).not.toContain("Approved on chain");
    expect(mocks.readMilestoneRecord).not.toHaveBeenCalled();
  });

  it("on, for a note with no linked project: unverified", async () => {
    vi.stubEnv("NEXT_PUBLIC_QDIT_INTEGRATION", "1");
    mocks.projectLink = null;
    const html = await render();
    expect(html).toContain('data-testid="receipt-link-mismatch"');
    expect(mocks.readMilestoneRecord).not.toHaveBeenCalled();
  });

  it("on, with qdit's origin known: links qdit's milestone page once qdit answers it anonymously", async () => {
    vi.stubEnv("NEXT_PUBLIC_QDIT_INTEGRATION", "1");
    vi.stubEnv("QDIT_API_BASE_URL", "https://qdit.example/api/v1");
    const url = `https://qdit.example/p/soroban-payroll/${MILESTONE}`;
    const fetchMock = vi.fn(async () => new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const html = await render();
    expect(fetchMock).toHaveBeenCalledWith(url, expect.objectContaining({ redirect: "manual", credentials: "omit" }));
    expect(html).toContain(`href="${url}"`);
    // The slug appears only inside the URL qdit itself serves.
    expect(html.replaceAll(url, "")).not.toContain("soroban-payroll");
  });
});

describe("/d/[docId]: the full proof chain (WP-3.3)", () => {
  it("on: each receipt folds out the four steps, from the page's own reads", async () => {
    vi.stubEnv("NEXT_PUBLIC_QDIT_INTEGRATION", "1");
    const html = await render();
    const section = html.match(RECEIPTS_SECTION)![0];
    expect(section).toContain('data-testid="proof-chain"');
    expect(section).toContain("Full proof chain: 4 of 4 steps done");
    // Step 1 from the history the page read: h2 was signed while v3 was current.
    expect(section).toContain("Signed at the current plan version");
    expect(section).toContain(`href="https://stellar.expert/explorer/testnet/tx/${"f".repeat(64)}"`);
    expect(section).toContain(`get_node(&quot;${DOC}&quot;, &quot;h2&quot;)`);
    // No more reads than the receipt's own (milestone reads may come from the instance cache).
    expect(mocks.readNode).toHaveBeenCalledTimes(1);
    expect(mocks.readMilestoneRecord.mock.calls.length).toBeLessThanOrEqual(1);
    // Still nothing from the link row.
    expect(html).not.toContain("soroban-payroll");
  });

  it("off: no chain view", async () => {
    vi.stubEnv("NEXT_PUBLIC_QDIT_INTEGRATION", "");
    const html = await render();
    expect(html).not.toContain("proof-chain");
    expect(html).not.toContain("Full proof chain");
  });
});

describe("/d/[docId]: Horizon history unreadable (D-85)", () => {
  /** h2's record is on chain; only the history read fails. */
  function horizonDown() {
    const onChain = historyWith([nodeEvent("h2", "qdit", REF, 2)]);
    mocks.history = null;
    mocks.readNode.mockImplementation(async (_doc: string, nodeId: string) => {
      const e = onChain.nodes.find((n) => n.nodeId === nodeId);
      return e ? { status: e.status, tool: e.tool, artifactRef: e.artifactRef, updatedAt: 1 } : null;
    });
  }

  it("on: the receipt still shows, from get_node of the note's qdit-linked headings", async () => {
    vi.stubEnv("NEXT_PUBLIC_QDIT_INTEGRATION", "1");
    horizonDown();
    const html = await render();
    const section = html.match(RECEIPTS_SECTION)![0];
    expect(section).toContain('data-testid="qdit-receipt"');
    expect(section).toContain("Approved on chain");
    expect(section).toContain('data-testid="receipts-history-unread"');
    expect(section).toContain("Full proof chain: 3 of 4 steps done");
    expect(mocks.readNode).toHaveBeenCalledWith(DOC, "h2");
    expect(mocks.from.mock.calls.map(([name]) => name)).toContain("node_links");
    // Build status does not claim nothing was recorded.
    expect(html).toContain('data-testid="build-status-unread"');
    expect(html).not.toContain("No node statuses have been recorded");
    expect(html).not.toContain("soroban-payroll");
  });

  it("on: a linked heading whose record does not name qdit shows no receipt", async () => {
    vi.stubEnv("NEXT_PUBLIC_QDIT_INTEGRATION", "1");
    horizonDown();
    mocks.nodeLinks = [{ node_id: "h1" }];
    const html = await render();
    expect(html).not.toContain('data-testid="qdit-receipts"');
    expect(html).toContain('data-testid="build-status-unread"');
  });

  it("off: no link rows read, and Build status says history could not be read", async () => {
    vi.stubEnv("NEXT_PUBLIC_QDIT_INTEGRATION", "");
    horizonDown();
    const html = await render();
    expect(html).not.toContain('data-testid="qdit-receipts"');
    expect(mocks.from.mock.calls.map(([name]) => name)).not.toContain("node_links");
    expect(mocks.readNode).not.toHaveBeenCalled();
    expect(html).toContain("Node statuses could not be read from Horizon right now.");
    expect(html).not.toContain("No node statuses have been recorded");
  });

  it("with history read, an empty Build status still says none were recorded", async () => {
    vi.stubEnv("NEXT_PUBLIC_QDIT_INTEGRATION", "");
    mocks.history = historyWith([]);
    const html = await render();
    expect(html).toContain("No node statuses have been recorded for this document.");
    expect(html).not.toContain("build-status-unread");
  });
});

describe("/d/[docId] Share / Embed (DOQ-72)", () => {
  it("offers the badge and card for an anchored document", async () => {
    vi.stubEnv("NEXT_PUBLIC_QDIT_INTEGRATION", "");
    const html = await render();
    expect(html).toContain('data-testid="share-embed-section"');
    expect(html).toContain(`/api/badge/${DOC}`);
    expect(html).toContain(`/embed/d/${DOC}`);
  });

  it("points oEmbed consumers at the card", async () => {
    const { generateMetadata } = await import("./page");
    const metadata = await generateMetadata({ params: Promise.resolve({ docId: DOC }) } as never);
    const types = metadata.alternates?.types as Record<string, string>;
    const oembed = types["application/json+oembed"];
    expect(oembed).toContain("/api/oembed?url=");
    expect(oembed).toContain(encodeURIComponent(`/d/${DOC}`));
    expect(oembed.endsWith("&format=json")).toBe(true);
  });
});

describe("/d/[docId] link to plan vs shipped (DOQ-73)", () => {
  it("is offered with two or more versions", async () => {
    vi.stubEnv("NEXT_PUBLIC_QDIT_INTEGRATION", "");
    const history = historyWith([]);
    mocks.history = { ...history, versions: [{ ...history.versions[0], version: 2 }, ...history.versions] };
    const html = await render();
    expect(html).toContain(`href="/d/${DOC}/diff"`);
  });

  it("is not offered with one version, or when versions cannot be numbered", async () => {
    vi.stubEnv("NEXT_PUBLIC_QDIT_INTEGRATION", "");
    mocks.history = historyWith([]);
    expect(await render()).not.toContain('data-testid="compare-versions"');
    const history = historyWith([]);
    mocks.history = { ...history, versions: [{ ...history.versions[0], version: 2 }, ...history.versions], incomplete: true };
    expect(await render()).not.toContain('data-testid="compare-versions"');
  });
});

describe("statuses the GitHub bot signed (DOQ-76)", () => {
  it("are labelled auto-verified by GitHub, with the PR and its checks", async () => {
    const { Keypair } = await import("@stellar/stellar-sdk");
    const key = Keypair.random();
    vi.stubEnv("NEXT_PUBLIC_QDIT_INTEGRATION", "");
    vi.stubEnv("DOQTRI_GITHUB_BOT_SECRET", key.secret());
    const bot = key.publicKey();
    const pr = "https://github.com/acme/rocket/pull/12";
    mocks.history = historyWith([{ ...nodeEvent("h1", "github-bot", pr, 1), signer: bot }]);
    const html = await render();
    expect(html).toContain('data-testid="auto-verified"');
    expect(html).toContain(`auto-verified by GitHub (bot ${bot.slice(0, 4)}…${bot.slice(-4)})`);
    expect(html).toContain(`href="${pr}/checks"`);
  });

  it("are not, when only the tool name says github-bot", async () => {
    const { Keypair } = await import("@stellar/stellar-sdk");
    vi.stubEnv("NEXT_PUBLIC_QDIT_INTEGRATION", "");
    vi.stubEnv("DOQTRI_GITHUB_BOT_SECRET", Keypair.random().secret());
    mocks.history = historyWith([nodeEvent("h1", "github-bot", "https://github.com/acme/rocket/pull/12", 1)]);
    expect(await render()).not.toContain('data-testid="auto-verified"');
  });
});
