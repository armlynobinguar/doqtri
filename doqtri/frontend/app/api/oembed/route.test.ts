import { describe, expect, it, vi } from "vitest";

/* The oEmbed route (DOQ-72) with its summary loader mocked. */

const DOC = "1ddab12a-1b57-49c6-8a32-558ca51deeec";

vi.mock("@/lib/audit/summary", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/audit/summary")>()),
  loadAuditSummary: async (docId: string) => ({
    state: "anchored",
    docId,
    network: "testnet",
    version: 2,
    contentHash: "ab".repeat(32),
    updatedAt: 1_792_843_200,
    txHash: null,
    title: "Q4 roadmap",
    nodes: null,
  }),
}));

const { GET } = await import("./route");

function call(query: string) {
  return GET(new Request(`http://localhost:3000/api/oembed?${query}`));
}

describe("GET /api/oembed", () => {
  it("answers an audit URL on this host with the card", async () => {
    const res = await call(`url=${encodeURIComponent(`http://localhost:3000/d/${DOC}`)}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("cache-control")).toContain("s-maxage=300");
    const body = await res.json();
    expect(body).toMatchObject({ type: "rich", title: "Q4 roadmap", provider_url: "http://localhost:3000" });
    expect(body.html).toContain(`http://localhost:3000/embed/d/${DOC}`);
  });

  it("answers the production host's URLs too", async () => {
    const res = await call(`url=${encodeURIComponent(`https://www.doqtri.xyz/embed/d/${DOC}`)}`);
    expect(res.status).toBe(200);
    expect((await res.json()).html).toContain(`https://www.doqtri.xyz/embed/d/${DOC}`);
  });

  it("is a 404 for another site's URL or none", async () => {
    expect((await call(`url=${encodeURIComponent(`https://example.com/d/${DOC}`)}`)).status).toBe(404);
    expect((await call("")).status).toBe(404);
  });

  it("is a 501 for XML", async () => {
    expect((await call(`url=${encodeURIComponent(`http://localhost:3000/d/${DOC}`)}&format=xml`)).status).toBe(501);
  });
});
