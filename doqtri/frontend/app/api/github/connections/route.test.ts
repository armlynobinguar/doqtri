import { beforeEach, describe, expect, it, vi } from "vitest";

/* /api/github/connections (DOQ-76) with Supabase mocked: admins only, secrets only to admins. */

const WS = "10000000-0000-4000-8000-000000000001";
const CONN = "50000000-0000-4000-8000-000000000001";

const m = vi.hoisted(() => ({
  user: { id: "u1" } as { id: string } | null,
  admin: true,
  connections: [] as unknown[],
  deliveries: [] as unknown[],
  inserted: [] as unknown[],
  insertError: null as unknown,
  count: 0,
  revoked: [] as unknown[],
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: m.user } }) },
    rpc: async () => ({ data: m.admin }),
    from: (table: string) => {
      const q = {
        select: () => q,
        eq: () => q,
        in: () => q,
        is: () => q,
        limit: async () => ({ data: m.deliveries, error: null }),
        order: () => (table === "github_repo_connections" ? Promise.resolve({ data: m.connections, error: null }) : q),
      };
      return q;
    },
  }),
  createSupabaseAdminClient: () => ({
    from: () => {
      const q = {
        select: (_c?: string, opts?: { head?: boolean }) => (opts?.head ? countQ : q),
        insert: (row: Record<string, unknown>) => ({
          select: () => ({
            single: async () => {
              if (m.insertError) return { data: null, error: m.insertError };
              m.inserted.push(row);
              return { data: { id: CONN, repo: row.repo, mode: row.mode, created_at: "t" }, error: null };
            },
          }),
        }),
        update: (row: unknown) => {
          const u = { eq: () => u, is: () => u, select: async () => (m.revoked.push(row), { data: [{ id: CONN }], error: null }) };
          return u;
        },
      };
      const countQ = { eq: () => countQ, is: async () => ({ count: m.count }) };
      return q;
    },
  }),
}));

beforeEach(() => {
  vi.stubEnv("GITHUB_WEBHOOK_SEED", "s".repeat(40));
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
  m.user = { id: "u1" };
  m.admin = true;
  m.connections = [{ id: CONN, repo: "acme/rocket", mode: "webhook", created_at: "t" }];
  m.deliveries = [];
  m.inserted = [];
  m.insertError = null;
  m.count = 0;
  m.revoked = [];
});

const req = (method: string, body?: unknown, query = "") =>
  new Request(`https://doqtri.example/api/github/connections${query}`, { method, body: body ? JSON.stringify(body) : undefined });

describe("POST", () => {
  it("connects a repo for an admin and hands back its webhook setup", async () => {
    const { POST } = await import("./route");
    const res = await POST(req("POST", { workspaceId: WS, repo: "https://github.com/Acme/Rocket" }));
    expect(res.status).toBe(201);
    expect(m.inserted[0]).toMatchObject({ workspace_id: WS, repo: "acme/rocket", mode: "webhook" });
    const { connection } = await res.json();
    expect(connection.setup.payloadUrl).toBe(`https://doqtri.example/api/github/webhook?c=${CONN}`);
    expect(connection.setup.secret).toMatch(/^[0-9a-f]{64}$/);
  });

  it("refuses an editor, a bad repo, a duplicate and a full workspace", async () => {
    const { POST } = await import("./route");
    m.admin = false;
    expect((await POST(req("POST", { workspaceId: WS, repo: "acme/rocket" }))).status).toBe(403);
    m.admin = true;
    expect((await POST(req("POST", { workspaceId: WS, repo: "not a repo" }))).status).toBe(400);
    m.insertError = { code: "23505", message: "dup" };
    expect((await POST(req("POST", { workspaceId: WS, repo: "acme/rocket" }))).status).toBe(409);
    m.insertError = null;
    m.count = 20;
    expect((await POST(req("POST", { workspaceId: WS, repo: "acme/other" }))).status).toBe(409);
  });
});

describe("GET", () => {
  it("shows secrets to admins only", async () => {
    const { GET } = await import("./route");
    const asAdmin = await (await GET(req("GET", undefined, `?workspaceId=${WS}`))).json();
    expect(asAdmin.connections[0].setup.secret).toMatch(/^[0-9a-f]{64}$/);
    m.admin = false;
    const asViewer = await (await GET(req("GET", undefined, `?workspaceId=${WS}`))).json();
    expect(asViewer.connections[0]).not.toHaveProperty("setup");
    expect(JSON.stringify(asViewer)).not.toMatch(/[0-9a-f]{64}/);
  });

  it("lists recent deliveries with their outcome", async () => {
    m.deliveries = [
      { delivery_id: "d1", repo: "acme/rocket", event: "pull_request", action: "closed", received_at: "t", status: "applied", detail: "PR #12 merged", outcome: [{ node: "h2", result: "applied" }] },
    ];
    const { GET } = await import("./route");
    const body = await (await GET(req("GET", undefined, `?workspaceId=${WS}`))).json();
    expect(body.deliveries[0]).toMatchObject({ deliveryId: "d1", status: "applied", outcome: [{ node: "h2", result: "applied" }] });
  });

  it("needs a signed-in user", async () => {
    m.user = null;
    const { GET } = await import("./route");
    expect((await GET(req("GET", undefined, `?workspaceId=${WS}`))).status).toBe(401);
  });
});

describe("DELETE", () => {
  it("disconnects for an admin only", async () => {
    const { DELETE } = await import("./route");
    expect((await DELETE(req("DELETE", { workspaceId: WS, id: CONN }))).status).toBe(200);
    expect(m.revoked).toHaveLength(1);
    m.admin = false;
    expect((await DELETE(req("DELETE", { workspaceId: WS, id: CONN }))).status).toBe(403);
    expect(m.revoked).toHaveLength(1);
  });
});
