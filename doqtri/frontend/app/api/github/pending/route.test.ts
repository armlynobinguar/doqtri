import { beforeEach, describe, expect, it, vi } from "vitest";

/* /api/github/pending (DOQ-76): only the ledger resolves a queued move. */

const DOC = "6ab2f80f-6d44-4456-89e9-8ca08aecf6ec";

const m = vi.hoisted(() => ({
  user: { id: "u1" } as { id: string } | null,
  member: { ok: true, role: "editor", doc: {} } as unknown,
  open: [] as { id: string; node_id: string; target_status: string }[],
  chain: {} as Record<string, string | null>,
  chainDown: false,
  resolvedIds: [] as string[],
  resolvedWith: null as unknown,
}));

vi.mock("@/lib/stellar/contract-client", () => ({
  DoqtriRegistry: {
    readNode: async (_doc: string, node: string) => {
      if (m.chainDown) throw new Error("rpc down");
      return m.chain[node] ? { status: m.chain[node] } : null;
    },
  },
}));
vi.mock("@/lib/workspace-docs", () => ({ loadMemberDocument: async () => m.member }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: m.user } }) } }),
  createSupabaseAdminClient: () => ({
    from: () => {
      const q = {
        select: () => q,
        eq: () => q,
        is: async () => ({ data: m.open, error: null }),
        update: (row: unknown) => ({
          in: async (_c: string, ids: string[]) => {
            m.resolvedIds = ids;
            m.resolvedWith = row;
            return { error: null };
          },
        }),
      };
      return q;
    },
  }),
}));

const post = async (body: unknown) => {
  const { POST } = await import("./route");
  return POST(new Request("http://localhost/api/github/pending", { method: "POST", body: JSON.stringify(body) }));
};

beforeEach(() => {
  m.user = { id: "u1" };
  m.member = { ok: true, role: "editor", doc: {} };
  m.open = [
    { id: "p1", node_id: "h2", target_status: "Verified" },
    { id: "p2", node_id: "h3", target_status: "Built" },
  ];
  m.chain = {};
  m.chainDown = false;
  m.resolvedIds = [];
  m.resolvedWith = null;
});

describe("POST: resolving after the owner's signature", () => {
  it("resolves only the moves the ledger now shows done", async () => {
    m.chain = { h2: "Verified", h3: "Building" };
    const res = await post({ docId: DOC, txHash: "a".repeat(64) });
    expect(await res.json()).toEqual({ resolved: 1, open: 1 });
    expect(m.resolvedIds).toEqual(["p1"]);
    expect(m.resolvedWith).toMatchObject({ resolved_tx: "a".repeat(64) });
  });

  it("counts a node already past its target as done", async () => {
    m.chain = { h2: "Verified", h3: "Verified" };
    expect(await (await post({ docId: DOC })).json()).toEqual({ resolved: 2, open: 0 });
  });

  it("resolves nothing a request claims but the ledger doesn't show", async () => {
    const res = await post({ docId: DOC, txHash: "b".repeat(64) });
    expect(await res.json()).toEqual({ resolved: 0, open: 2 });
    expect(m.resolvedIds).toEqual([]);
  });

  it("answers 503 when the ledger can't be read, and refuses viewers", async () => {
    m.chainDown = true;
    expect((await post({ docId: DOC })).status).toBe(503);
    m.member = { ok: false, reason: "forbidden", role: "viewer" };
    expect((await post({ docId: DOC })).status).toBe(403);
  });
});
