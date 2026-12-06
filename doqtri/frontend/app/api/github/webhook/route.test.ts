import { beforeEach, describe, expect, it, vi } from "vitest";
import { signBody } from "@/lib/github/webhook-signature";

/*
 * /api/github/webhook (DOQ-76) with Supabase, the rate limit and the
 * processor mocked: signatures, unknown events, replays, and that work
 * happens after the response.
 */

const SEED = "seed-".padEnd(40, "x");
const APP = "app-secret-".padEnd(40, "y");
const CONN = "50000000-0000-4000-8000-000000000001";
const DELIVERY = "72d3162e-cc78-11e3-81ab-4c9367dc0958";

const m = vi.hoisted(() => ({
  connection: { id: "50000000-0000-4000-8000-000000000001", workspace_id: "w1", repo: "acme/rocket" } as unknown,
  appConnections: [] as unknown[],
  seen: new Set<string>(),
  errored: new Set<string>(),
  inserted: [] as Record<string, unknown>[],
  updated: [] as Record<string, unknown>[],
  limit: { ok: true } as unknown,
  scheduled: [] as (() => Promise<void>)[],
  processed: [] as unknown[],
}));

vi.mock("next/server", async (orig) => ({ ...(await orig<object>()), after: (task: () => Promise<void>) => m.scheduled.push(task) }));
vi.mock("@/lib/rate-limit", () => ({ consumeRateLimit: async () => m.limit }));
vi.mock("@/lib/github/webhook-processor", () => ({
  defaultDeps: () => ({}),
  deliveryStatus: () => "applied",
  processRecheck: async (...args: unknown[]) => {
    m.processed.push(args);
    return [{ doc: "d", node: "h2", pr: 12, result: "applied", tx: "e".repeat(64), reason: "ok" }];
  },
}));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseAdminClient: () => ({
    from: (table: string) => {
      const q = {
        select: () => q,
        eq: () => q,
        is: () => (table === "github_repo_connections" ? Object.assign(Promise.resolve({ data: m.appConnections, error: null }), q) : q),
        maybeSingle: async () => ({ data: m.connection, error: null }),
        insert: async (row: Record<string, unknown>) => {
          if (m.seen.has(String(row.delivery_id))) return { error: { code: "23505", message: "duplicate" } };
          m.seen.add(String(row.delivery_id));
          m.inserted.push(row);
          return { error: null };
        },
        update: (row: Record<string, unknown>) => {
          m.updated.push(row);
          const filters: Record<string, unknown> = {};
          const u = {
            eq: (k: string, v: unknown) => {
              filters[k] = v;
              return Object.assign(Promise.resolve({ error: null }), u);
            },
            // The claim of a delivery that ended in an error.
            select: async () => {
              const id = String(filters.delivery_id);
              if (filters.status === "error" && m.errored.has(id)) {
                m.errored.delete(id);
                return { data: [{ delivery_id: id }], error: null };
              }
              return { data: [], error: null };
            },
          };
          return u;
        },
      };
      return q;
    },
  }),
}));

const merged = JSON.stringify({
  action: "closed",
  number: 12,
  pull_request: { number: 12, merged: true, head: { sha: "a".repeat(40) } },
  repository: { full_name: "Acme/Rocket" },
});

async function deliver(opts: { body?: string; event?: string; delivery?: string; signature?: string | null; secret?: string; query?: string } = {}) {
  const { POST } = await import("./route");
  const { connectionSecret } = await import("@/lib/github/webhook-signature");
  const body = opts.body ?? merged;
  const secret = opts.secret ?? connectionSecret(CONN, SEED)!;
  const headers: Record<string, string> = {
    "x-github-event": opts.event ?? "pull_request",
    "x-github-delivery": opts.delivery ?? DELIVERY,
  };
  const signature = opts.signature === undefined ? signBody(body, secret) : opts.signature;
  if (signature) headers["x-hub-signature-256"] = signature;
  return POST(new Request(`https://doqtri.app/api/github/webhook${opts.query ?? `?c=${CONN}`}`, { method: "POST", body, headers }));
}

beforeEach(() => {
  vi.stubEnv("GITHUB_WEBHOOK_SEED", SEED);
  vi.stubEnv("GITHUB_APP_WEBHOOK_SECRET", APP);
  m.connection = { id: CONN, workspace_id: "w1", repo: "acme/rocket" };
  m.appConnections = [];
  m.seen = new Set();
  m.errored = new Set();
  m.inserted = [];
  m.updated = [];
  m.limit = { ok: true };
  m.scheduled = [];
  m.processed = [];
});

describe("signatures", () => {
  it("accepts a repo webhook signed with its connection's derived secret, answers 202 and works after", async () => {
    const res = await deliver();
    expect(res.status).toBe(202);
    expect(m.inserted[0]).toMatchObject({ delivery_id: DELIVERY, connection_id: CONN, repo: "acme/rocket", event: "pull_request", status: "processing" });
    expect(m.processed).toHaveLength(0);
    await m.scheduled[0]();
    expect(m.processed).toHaveLength(1);
    expect(m.updated.at(-1)).toMatchObject({ status: "applied" });
  });

  it("refuses a wrong, missing or tampered signature before reading anything", async () => {
    expect((await deliver({ secret: "another-secret" })).status).toBe(401);
    expect((await deliver({ signature: null })).status).toBe(401);
    const res = await deliver({ signature: signBody(merged.replace("12", "13"), "x") });
    expect(res.status).toBe(401);
    expect(m.inserted).toEqual([]);
  });

  it("refuses a repo webhook when no seed is configured", async () => {
    vi.stubEnv("GITHUB_WEBHOOK_SEED", "");
    expect((await deliver()).status).toBe(401);
  });

  it("accepts a GitHub App delivery signed with the App secret, for every workspace connected to the repo", async () => {
    m.appConnections = [
      { id: "c1", workspace_id: "w1", repo: "acme/rocket" },
      { id: "c2", workspace_id: "w2", repo: "acme/rocket" },
    ];
    const res = await deliver({ query: "", secret: APP });
    expect(res.status).toBe(202);
    await m.scheduled[0]();
    expect((m.processed[0] as unknown[])[1]).toEqual([
      { id: "c1", workspaceId: "w1", repo: "acme/rocket" },
      { id: "c2", workspaceId: "w2", repo: "acme/rocket" },
    ]);
  });

  it("refuses a hook installed on another repository than the one connected", async () => {
    m.connection = { id: CONN, workspace_id: "w1", repo: "acme/other" };
    expect((await deliver()).status).toBe(422);
  });

  it("answers 410 once the connection was removed", async () => {
    m.connection = null;
    expect((await deliver()).status).toBe(410);
  });
});

describe("events and replays", () => {
  it("refuses unknown events and malformed delivery ids", async () => {
    expect((await deliver({ event: "push" })).status).toBe(400);
    expect((await deliver({ event: "check_run" })).status).toBe(400);
    expect((await deliver({ delivery: "x" })).status).toBe(400);
    expect(m.inserted).toEqual([]);
  });

  it("processes a delivery id once: a replay is answered without doing anything", async () => {
    expect((await deliver()).status).toBe(202);
    const replay = await deliver();
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual({ ok: true, duplicate: true });
    expect(m.scheduled).toHaveLength(1);
  });

  it("runs a delivery again only when its earlier run ended in an error", async () => {
    expect((await deliver()).status).toBe(202);
    m.errored.add(DELIVERY);
    const redelivered = await deliver();
    expect(redelivered.status).toBe(202);
    expect(m.scheduled).toHaveLength(2);
    // Claimed once: a second redelivery is a plain duplicate again.
    expect(await (await deliver()).json()).toEqual({ ok: true, duplicate: true });
    expect(m.scheduled).toHaveLength(2);
  });

  it("answers a ping, and logs an ignored action without scheduling work", async () => {
    const ping = await deliver({ event: "ping", body: JSON.stringify({ zen: "Design for failure.", repository: { full_name: "acme/rocket" } }) });
    expect(ping.status).toBe(200);
    const opened = await deliver({
      delivery: "82d3162e-cc78-11e3-81ab-4c9367dc0958",
      body: JSON.stringify({ action: "opened", pull_request: { number: 12, merged: false }, repository: { full_name: "acme/rocket" } }),
    });
    expect(opened.status).toBe(200);
    expect(m.inserted.map((r) => r.status)).toEqual(["ignored", "ignored"]);
    expect(m.scheduled).toHaveLength(0);
  });

  it("rate-limits per repository", async () => {
    m.limit = { ok: false, reason: "limited", retryAfterSeconds: 30 };
    const res = await deliver();
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("30");
    expect(m.inserted).toEqual([]);
  });

  it("refuses an oversized body", async () => {
    expect((await deliver({ body: "x".repeat(1_048_577) })).status).toBe(413);
  });
});
