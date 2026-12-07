import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Keypair, Networks, Transaction } from "@stellar/stellar-sdk";

/*
 * GET/POST /api/auth/sep10 (WP-4.8, DOQ-65). The service-role client is a
 * fake: consume_web_auth_nonce() keeps used keys in a set and
 * consume_rate_limit() answers what a test sets, as the SQL does
 * (backend/tests/web_auth_nonces.test.sql and mindmap_share_expiry.test.sql
 * test the SQL itself).
 */

const server = Keypair.random();
const client = Keypair.random();

vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://doqtri.test");
vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-secret");

const used = new Set<string>();
let nonceError: { message: string } | null = null;
let limit: { allowed: boolean; refused_by: string | null; retry_after_seconds: number } | null;
const scopes: string[] = [];
const admin = {
  rpc: async (name: string, args: { p_key: string; p_scope: string }) => {
    if (name === "consume_rate_limit") {
      scopes.push(args.p_scope);
      return limit ? { data: [limit], error: null } : { data: null, error: { message: "down" } };
    }
    if (name !== "consume_web_auth_nonce") throw new Error(`unexpected rpc ${name}`);
    if (nonceError) return { data: null, error: nonceError };
    const fresh = !used.has(args.p_key);
    used.add(args.p_key);
    return { data: fresh, error: null };
  },
};
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: () => admin }));

const { GET, POST, OPTIONS } = await import("./route");
const { verifyWebAuthToken, bindingHash, BINDING_COOKIE } = await import("@/lib/web-auth");

const URL_BASE = "https://doqtri.test/api/auth/sep10";
const get = (query: string, headers: Record<string, string> = {}) => GET(new Request(`${URL_BASE}?${query}`, { headers }));
const postJson = (body: unknown) =>
  POST(new Request(URL_BASE, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
const postForm = (transaction: string) =>
  POST(
    new Request(URL_BASE, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ transaction }).toString(),
    }),
  );

/** A signed challenge, and the binding cookie value its GET set. */
async function signedChallenge(account = client): Promise<{ xdr: string; binding: string }> {
  const res = await get(`account=${account.publicKey()}`);
  expect(res.status).toBe(200);
  const binding = res.headers.get("set-cookie")!.match(new RegExp(`${BINDING_COOKIE}=([^;]+)`))![1];
  const { transaction, network_passphrase } = (await res.json()) as { transaction: string; network_passphrase: string };
  expect(network_passphrase).toBe(Networks.TESTNET);
  const tx = new Transaction(transaction, network_passphrase);
  tx.sign(account);
  return { xdr: tx.toXDR(), binding };
}

beforeEach(() => {
  vi.stubEnv("STELLAR_WEB_AUTH_SEP10", "1");
  vi.stubEnv("STELLAR_WEB_AUTH_SIGNING_KEY", server.publicKey());
  vi.stubEnv("STELLAR_WEB_AUTH_SIGNING_SECRET", server.secret());
  vi.stubEnv("VERCEL_URL", "doqtri-abc123.vercel.app");
  used.clear();
  nonceError = null;
  limit = { allowed: true, refused_by: null, retry_after_seconds: 0 };
  scopes.length = 0;
});
afterEach(() => vi.restoreAllMocks());

describe("GET /api/auth/sep10", () => {
  it("answers a challenge for a G… account with CORS, no caching and the binding cookie", async () => {
    const res = await get(`account=${client.publicKey()}&home_domain=doqtri.test&client_domain=wallet.example`);
    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const cookie = res.headers.get("set-cookie")!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    const value = cookie.match(new RegExp(`${BINDING_COOKIE}=([^;]+)`))![1];

    const { transaction } = (await res.json()) as { transaction: string };
    const tx = new Transaction(transaction, Networks.TESTNET);
    expect(tx.source).toBe(server.publicKey());
    // client_domain is ignored; the binding entry carries the cookie's hash.
    const ops = tx.operations as { name: string; value: Buffer }[];
    expect(ops.map((op) => op.name)).toEqual(["doqtri.test auth", "web_auth_domain", "client_binding"]);
    expect(ops[2].value.equals(bindingHash(value))).toBe(true);
    expect(scopes).toEqual(["sep10-challenge"]);
  });

  it("signs a preview's challenge for the preview's own host", async () => {
    const res = await get(`account=${client.publicKey()}`, { host: "doqtri-abc123.vercel.app" });
    const { transaction } = (await res.json()) as { transaction: string };
    const ops = new Transaction(transaction, Networks.TESTNET).operations as { name: string; value: Buffer }[];
    expect(ops[0].name).toBe("doqtri-abc123.vercel.app auth");
    expect(ops[1].value.toString()).toBe("doqtri-abc123.vercel.app");
  });

  it("answers 400 for a C… contract account, pointing at SEP-45 and saying whether it is served", async () => {
    const contract = "CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ";
    const res = await get(`account=${contract}`);
    expect(res.status).toBe(400);
    // Off: the message DOQ-65 shipped with.
    expect(((await res.json()) as { error: string }).error).toBe(
      "Contract accounts (C…) sign in through SEP-45, which is not available yet.",
    );

    vi.stubEnv("STELLAR_WEB_AUTH_SEP45", "1");
    vi.stubEnv("STELLAR_WEB_AUTH_CONTRACT_ID", contract);
    const served = await get(`account=${contract}`);
    expect(served.status).toBe(400);
    expect(((await served.json()) as { error: string }).error).toBe("Contract accounts (C…) sign in through SEP-45.");
    vi.stubEnv("STELLAR_WEB_AUTH_SEP45", "");
  });

  it("answers 400 for a missing or malformed account, a memo, or another home_domain", async () => {
    expect((await get("")).status).toBe(400);
    expect((await get("account=GNOTAKEY")).status).toBe(400);
    expect((await get(`account=${client.publicKey()}&memo=1`)).status).toBe(400);
    expect((await get(`account=${client.publicKey()}&home_domain=evil.test`)).status).toBe(400);
  });

  it("is 404 while SEP-10 is off and 503 while the signing secret does not match the key", async () => {
    vi.stubEnv("STELLAR_WEB_AUTH_SEP10", "");
    expect((await get(`account=${client.publicKey()}`)).status).toBe(404);
    expect((await postJson({ transaction: "x" })).status).toBe(404);

    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("STELLAR_WEB_AUTH_SEP10", "1");
    vi.stubEnv("STELLAR_WEB_AUTH_SIGNING_SECRET", Keypair.random().secret());
    expect((await get(`account=${client.publicKey()}`)).status).toBe(503);
    expect((await postJson({ transaction: "x" })).status).toBe(503);
  });

  it("is rate-limited: 429 with Retry-After, 503 when the count cannot be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    limit = { allowed: false, refused_by: "client", retry_after_seconds: 42 };
    const res = await get(`account=${client.publicKey()}`);
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("42");
    expect((await postJson({ transaction: "x" })).status).toBe(429);
    expect(scopes).toEqual(["sep10-challenge", "sep10-token"]);

    limit = null;
    expect((await get(`account=${client.publicKey()}`)).status).toBe(503);
  });

  it("answers the CORS preflight", () => {
    const res = OPTIONS();
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Methods")).toContain("POST");
  });
});

describe("POST /api/auth/sep10", () => {
  it("answers a token for a signed challenge (JSON), with the account as sub and the binding as bnd", async () => {
    const { xdr, binding } = await signedChallenge();
    const res = await postJson({ transaction: xdr });
    expect(res.status).toBe(200);
    const { token } = (await res.json()) as { token: string };
    const checked = verifyWebAuthToken(token, { iss: "https://doqtri.test/api/auth/sep10" }, "service-role-secret");
    expect(checked).toMatchObject({ ok: true, claims: { sub: client.publicKey(), bnd: bindingHash(binding).toString("hex") } });
  });

  it("takes the form-encoded body SEP-10 also allows", async () => {
    const res = await postForm((await signedChallenge()).xdr);
    expect(res.status).toBe(200);
    expect(await res.json()).toHaveProperty("token");
  });

  it("accepts each challenge once", async () => {
    const { xdr } = await signedChallenge();
    expect((await postJson({ transaction: xdr })).status).toBe(200);
    const replay = await postForm(xdr);
    expect(replay.status).toBe(400);
    expect(((await replay.json()) as { error: string }).error).toMatch(/already been used/);
  });

  it("refuses an unsigned challenge, a missing transaction and garbage", async () => {
    const res = await get(`account=${client.publicKey()}`);
    const { transaction } = (await res.json()) as { transaction: string };
    expect((await postJson({ transaction })).status).toBe(400);
    expect((await postJson({})).status).toBe(400);
    expect((await postJson({ transaction: "AAAA" })).status).toBe(400);
  });

  it("fails closed with 503 when the nonce cannot be recorded", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    nonceError = { message: "relation does not exist" };
    expect((await postJson({ transaction: (await signedChallenge()).xdr })).status).toBe(503);
  });
});
