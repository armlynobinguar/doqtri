import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuditSummary } from "@/lib/audit/summary";

/*
 * The badge route (DOQ-72) with its summary loader mocked: every state is an
 * SVG with a 200, the right headers, and no cookie.
 */

const mocks = vi.hoisted(() => ({ summary: null as AuditSummary | null, asked: [] as string[] }));

vi.mock("@/lib/audit/summary", () => ({
  loadAuditSummary: async (docId: string) => {
    mocks.asked.push(docId);
    return mocks.summary;
  },
}));

const { GET } = await import("./route");

const DOC = "1ddab12a-1b57-49c6-8a32-558ca51deeec";

async function badge(docId: string) {
  return GET(new Request(`http://localhost/api/badge/${docId}`), { params: Promise.resolve({ docId }) });
}

beforeEach(() => {
  mocks.asked = [];
});

describe("GET /api/badge/[docId]", () => {
  it("answers an anchored document with its badge", async () => {
    mocks.summary = {
      state: "anchored",
      docId: DOC,
      network: "testnet",
      version: 3,
      contentHash: "ab".repeat(32),
      updatedAt: 1_792_843_200,
      txHash: null,
      title: null,
      nodes: { total: 2, verified: 2, built: 0, building: 0, planned: 0 },
      signedOffBy: null,
      autoVerified: 0,
    };
    const res = await badge(DOC);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/svg+xml; charset=utf-8");
    expect(res.headers.get("cache-control")).toContain("stale-while-revalidate");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(res.headers.get("set-cookie")).toBeNull();
    const svg = await res.text();
    expect(svg).toContain("Verified on Stellar");
    expect(svg).toContain("v3 · 2/2 verified · testnet");
  });

  it("strips a .svg suffix before looking the document up", async () => {
    mocks.summary = { state: "not-anchored", docId: DOC };
    await badge(`${DOC}.svg`);
    expect(mocks.asked).toEqual([DOC]);
  });

  it("still answers 200 with a readable badge when the ledger is down", async () => {
    mocks.summary = { state: "unreachable", docId: DOC };
    const res = await badge(DOC);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("ledger unreachable");
    expect(res.headers.get("cache-control")).toContain("s-maxage=15");
  });

  it("answers an unknown id with a grey badge", async () => {
    mocks.summary = { state: "invalid", docId: "a<b" };
    const res = await badge("a<b");
    expect(await res.text()).toContain("unknown document");
  });
});
