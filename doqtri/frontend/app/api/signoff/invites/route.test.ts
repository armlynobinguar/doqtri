import { beforeEach, describe, expect, it, vi } from "vitest";

/*
 * /api/signoff/invites (DOQ-75) with Supabase, the registry and the rate
 * limit mocked: who may invite, how an email or address is resolved, and
 * what is stored. The rules themselves are in lib/signoff/invites.test.ts.
 */

const DOC = "6ab2f80f-6d44-4456-89e9-8ca08aecf6ec";
const ME = "00000000-0000-4000-8000-000000000001";
const OWNER = "GAAXPUKGR7B6RJ6CSEYKB4QA3FBHS6LHQWWLMISPLY3I7CVM7JELFN6Q";
const R1 = "GAVCMAE3ZHNFI4U3QJA2A6DD2VYVF7PHGCNNNUV4CW7JV5XMHFJZHQYE";
// A valid C… address (checksummed), standing in for a passkey wallet.
const WALLET = "CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ";
const INVITEE = "00000000-0000-4000-8000-000000000008";

const m = vi.hoisted(() => ({
  user: { id: "00000000-0000-4000-8000-000000000001" } as { id: string } | null,
  member: null as unknown,
  chainOwner: "GAAXPUKGR7B6RJ6CSEYKB4QA3FBHS6LHQWWLMISPLY3I7CVM7JELFN6Q" as string | null,
  chainError: false,
  live: [] as { reviewer_address: string }[],
  rpc: {} as Record<string, { data: unknown; error: unknown }>,
  rpcCalls: [] as [string, unknown][],
  limit: { ok: true } as unknown,
  inserted: [] as Record<string, unknown>[],
  insertError: null as unknown,
  updated: [] as unknown[],
  sessionRows: [] as unknown[],
}));

vi.mock("@/lib/stellar/config", async (orig) => ({
  ...(await orig<object>()),
  SIGNOFF_CONTRACT_ID: "CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD",
}));

vi.mock("@/lib/stellar/contract-client", () => ({
  DoqtriRegistry: {
    readDocument: async () => {
      if (m.chainError) throw new Error("rpc down");
      return m.chainOwner ? { owner: m.chainOwner, version: 3 } : null;
    },
  },
}));

vi.mock("@/lib/rate-limit", () => ({ consumeRateLimit: async () => m.limit }));

vi.mock("@/lib/workspace-docs", () => ({ loadMemberDocument: async () => m.member }));

function adminClient() {
  return {
    rpc: async (name: string, args: unknown) => {
      m.rpcCalls.push([name, args]);
      return m.rpc[name] ?? { data: null, error: null };
    },
    from: () => {
      const q = {
        select: () => q,
        eq: () => q,
        is: async () => ({ data: m.live, error: null }),
        insert: (row: Record<string, unknown>) => ({
          select: () => ({
            single: async () => {
              if (m.insertError) return { data: null, error: m.insertError };
              m.inserted.push(row);
              return { data: { id: "70000000-0000-4000-8000-000000000001", created_at: "2026-12-06T00:00:00Z", ...row }, error: null };
            },
          }),
        }),
        update: (changes: unknown) => {
          const u = {
            eq: () => u,
            is: () => u,
            select: async () => {
              m.updated.push(changes);
              return { data: [{ id: "x" }], error: null };
            },
          };
          return u;
        },
      };
      return q;
    },
  };
}

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: m.user } }) },
    from: () => {
      const q = { select: () => q, eq: () => q, is: () => q, order: async () => ({ data: m.sessionRows, error: null }) };
      return q;
    },
  }),
  createSupabaseAdminClient: () => adminClient(),
}));

async function post(body: unknown) {
  const { POST } = await import("./route");
  return POST(new Request("http://localhost/api/signoff/invites", { method: "POST", body: JSON.stringify(body) }));
}

beforeEach(() => {
  m.user = { id: ME };
  m.member = { ok: true, role: "admin", doc: { id: DOC, workspace_id: "w", user_id: ME } };
  m.chainOwner = OWNER;
  m.chainError = false;
  m.live = [];
  m.rpc = {};
  m.rpcCalls = [];
  m.limit = { ok: true };
  m.inserted = [];
  m.insertError = null;
  m.updated = [];
  m.sessionRows = [];
});

describe("POST by address", () => {
  it("stores the invite with the account behind the address, so it reaches their inbox", async () => {
    m.rpc.signoff_user_for_address = { data: INVITEE, error: null };
    const res = await post({ docId: DOC, to: R1 });
    expect(res.status).toBe(201);
    expect(m.inserted).toEqual([
      { document_id: DOC, reviewer_address: R1, invited_email: null, invitee_user_id: INVITEE, invited_by: ME },
    ]);
    expect((await res.json()).invite).toMatchObject({ reviewerAddress: R1, invitedEmail: null });
  });

  it("stores it without an account when the address has none", async () => {
    expect((await post({ docId: DOC, to: R1 })).status).toBe(201);
    expect(m.inserted[0]).toMatchObject({ invitee_user_id: null });
  });

  it("refuses an editor", async () => {
    m.member = { ok: true, role: "editor", doc: {} };
    const res = await post({ docId: DOC, to: R1 });
    expect(res.status).toBe(403);
    expect(m.inserted).toEqual([]);
  });

  it("refuses the note's own owner, a duplicate, and an unanchored note", async () => {
    expect((await post({ docId: DOC, to: OWNER })).status).toBe(422);
    m.live = [{ reviewer_address: R1 }];
    expect((await post({ docId: DOC, to: R1 })).status).toBe(409);
    m.live = [];
    m.chainOwner = null;
    expect(await (await post({ docId: DOC, to: R1 })).json()).toMatchObject({ code: "NOT_ANCHORED" });
    expect(m.inserted).toEqual([]);
  });

  it("answers 503 when the ledger can't be read", async () => {
    m.chainError = true;
    expect((await post({ docId: DOC, to: R1 })).status).toBe(503);
  });

  it("keeps one invite when two race", async () => {
    m.insertError = { code: "23505", message: "duplicate" };
    expect(await (await post({ docId: DOC, to: R1 })).json()).toMatchObject({ code: "ALREADY_INVITED" });
  });
});

describe("POST by email", () => {
  it("resolves a confirmed account's passkey wallet on this network and stores both", async () => {
    m.rpc.signoff_wallet_for_email = { data: [{ user_id: INVITEE, address: WALLET }], error: null };
    const res = await post({ docId: DOC, to: " Reviewer@Example.com " });
    expect(res.status).toBe(201);
    expect(m.rpcCalls).toContainEqual(["signoff_wallet_for_email", { p_email: "reviewer@example.com", p_network: "testnet" }]);
    expect(m.inserted[0]).toMatchObject({ reviewer_address: WALLET, invited_email: "reviewer@example.com", invitee_user_id: INVITEE });
  });

  it("says so when no account with a wallet uses the email", async () => {
    m.rpc.signoff_wallet_for_email = { data: [], error: null };
    const res = await post({ docId: DOC, to: "nobody@example.com" });
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ code: "NO_WALLET" });
  });

  it("checks the role before looking an email up, so editors can't probe emails", async () => {
    m.member = { ok: true, role: "editor", doc: {} };
    expect((await post({ docId: DOC, to: "reviewer@example.com" })).status).toBe(403);
    expect(m.rpcCalls).toEqual([]);
  });

  it("rate-limits email lookups", async () => {
    m.limit = { ok: false, reason: "limited", retryAfterSeconds: 60 };
    const res = await post({ docId: DOC, to: "reviewer@example.com" });
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("60");
    expect(m.rpcCalls).toEqual([]);
  });
});

describe("requests refused before any lookup", () => {
  it.each([
    [{ docId: DOC, to: "nonsense" }, 400],
    [{ docId: "nope", to: R1 }, 404],
    [{ docId: DOC }, 400],
  ])("%j answers %i", async (body, status) => {
    expect((await post(body)).status).toBe(status);
    expect(m.inserted).toEqual([]);
  });

  it("needs a signed-in user, and a member", async () => {
    m.user = null;
    expect((await post({ docId: DOC, to: R1 })).status).toBe(401);
    m.user = { id: ME };
    m.member = { ok: false, reason: "not_found" };
    expect((await post({ docId: DOC, to: R1 })).status).toBe(404);
  });
});

describe("GET and DELETE", () => {
  it("lists live invites through the session client", async () => {
    m.sessionRows = [{ id: "i", document_id: DOC, reviewer_address: R1, invited_email: null, created_at: "t" }];
    const { GET } = await import("./route");
    const res = await GET(new Request(`http://localhost/api/signoff/invites?docId=${DOC}`));
    expect(await res.json()).toEqual({ invites: [{ id: "i", documentId: DOC, reviewerAddress: R1, invitedEmail: null, createdAt: "t" }] });
  });

  it("lets an admin withdraw an invite, and refuses an editor", async () => {
    const { DELETE } = await import("./route");
    const del = (body: unknown) => DELETE(new Request("http://localhost", { method: "DELETE", body: JSON.stringify(body) }));
    const id = "70000000-0000-4000-8000-000000000001";
    expect((await del({ docId: DOC, id })).status).toBe(200);
    expect(m.updated).toHaveLength(1);
    m.member = { ok: false, reason: "forbidden", role: "editor" };
    expect((await del({ docId: DOC, id })).status).toBe(403);
    expect(m.updated).toHaveLength(1);
  });
});
