import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Horizon, Keypair, Networks, NotFoundError, Transaction } from "@stellar/stellar-sdk";

/*
 * GET/POST /api/auth/sep10 (WP-4.8, DOQ-65). The service-role client is a
 * fake whose consume_web_auth_nonce() keeps used keys in a set, as the SQL
 * does (backend/tests/web_auth_nonces.test.sql tests the SQL itself), and
 * Horizon answers "no such account" unless a test says otherwise.
 */

const server = Keypair.random();
const client = Keypair.random();

vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://doqtri.test");
vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-secret");

const used = new Set<string>();
let nonceError: { message: string } | null = null;
const admin = {
  rpc: async (name: string, args: { p_key: string }) => {
    if (name !== "consume_web_auth_nonce") throw new Error(`unexpected rpc ${name}`);
    if (nonceError) return { data: null, error: nonceError };
    const fresh = !used.has(args.p_key);
    used.add(args.p_key);
    return { data: fresh, error: null };
  },
};
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: () => admin }));

const { GET, POST, OPTIONS } = await import("./route");
const { verifyWebAuthToken } = await import("@/lib/web-auth");

const URL_BASE = "https://doqtri.test/api/auth/sep10";
const get = (query: string) => GET(new Request(`${URL_BASE}?${query}`));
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

async function signedChallenge(account = client): Promise<string> {
  const res = await get(`account=${account.publicKey()}`);
  expect(res.status).toBe(200);
  const { transaction, network_passphrase } = (await res.json()) as { transaction: string; network_passphrase: string };
  expect(network_passphrase).toBe(Networks.TESTNET);
  const tx = new Transaction(transaction, network_passphrase);
  tx.sign(account);
  return tx.toXDR();
}

beforeEach(() => {
  vi.stubEnv("STELLAR_WEB_AUTH_SEP10", "1");
  vi.stubEnv("STELLAR_WEB_AUTH_SIGNING_KEY", server.publicKey());
  vi.stubEnv("STELLAR_WEB_AUTH_SIGNING_SECRET", server.secret());
  used.clear();
  nonceError = null;
  vi.spyOn(Horizon.Server.prototype, "loadAccount").mockRejectedValue(new NotFoundError("not found", {}));
});
afterEach(() => vi.restoreAllMocks());

describe("GET /api/auth/sep10", () => {
  it("answers a challenge for a G… account, signed by the server, with CORS and no caching", async () => {
    const res = await get(`account=${client.publicKey()}&home_domain=doqtri.test&client_domain=wallet.example`);
    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const { transaction } = (await res.json()) as { transaction: string };
    const tx = new Transaction(transaction, Networks.TESTNET);
    expect(tx.source).toBe(server.publicKey());
    // client_domain is ignored: only the home-domain and web_auth_domain operations.
    expect(tx.operations.map((op) => (op as { name?: string }).name)).toEqual(["doqtri.test auth", "web_auth_domain"]);
  });

  it("answers 400 for a C… contract account, pointing at SEP-45", async () => {
    const res = await get("account=CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ");
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/SEP-45/);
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

  it("answers the CORS preflight", () => {
    const res = OPTIONS();
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Methods")).toContain("POST");
  });
});

describe("POST /api/auth/sep10", () => {
  it("answers a token for a signed challenge (JSON), whose sub is the account", async () => {
    const res = await postJson({ transaction: await signedChallenge() });
    expect(res.status).toBe(200);
    const { token } = (await res.json()) as { token: string };
    const checked = verifyWebAuthToken(token, { iss: "https://doqtri.test/api/auth/sep10" }, "service-role-secret");
    expect(checked).toMatchObject({ ok: true, claims: { sub: client.publicKey() } });
  });

  it("takes the form-encoded body SEP-10 also allows", async () => {
    const res = await postForm(await signedChallenge());
    expect(res.status).toBe(200);
    expect(await res.json()).toHaveProperty("token");
  });

  it("accepts each challenge once", async () => {
    const signed = await signedChallenge();
    expect((await postJson({ transaction: signed })).status).toBe(200);
    const replay = await postForm(signed);
    expect(replay.status).toBe(400);
    expect(((await replay.json()) as { error: string }).error).toMatch(/already been used/);
  });

  it("verifies an existing account's signers through Horizon", async () => {
    vi.spyOn(Horizon.Server.prototype, "loadAccount").mockResolvedValue({
      thresholds: { low_threshold: 0, med_threshold: 2, high_threshold: 2 },
      signers: [{ key: client.publicKey(), weight: 1, type: "ed25519_public_key" }],
    } as unknown as Horizon.AccountResponse);
    const res = await postJson({ transaction: await signedChallenge() });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/threshold/);
  });

  it("refuses an unsigned challenge, a missing transaction and garbage", async () => {
    const res = await get(`account=${client.publicKey()}`);
    const { transaction } = (await res.json()) as { transaction: string };
    expect((await postJson({ transaction })).status).toBe(400);
    expect((await postJson({})).status).toBe(400);
    expect((await postJson({ transaction: "AAAA" })).status).toBe(400);
  });

  it("fails closed with 503 when the nonce cannot be recorded or Horizon is down", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    nonceError = { message: "relation does not exist" };
    expect((await postJson({ transaction: await signedChallenge() })).status).toBe(503);

    nonceError = null;
    vi.spyOn(Horizon.Server.prototype, "loadAccount").mockRejectedValue(new Error("socket hang up"));
    expect((await postJson({ transaction: await signedChallenge() })).status).toBe(503);
  });
});
