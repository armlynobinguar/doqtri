import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Address, Keypair, Networks, StrKey, xdr } from "@stellar/stellar-sdk";

/*
 * GET/POST /api/auth/sep45 (WP-4.8, DOQ-66). No network: the Soroban RPC is
 * a fake that holds the web-auth contract's instance and stands in for the
 * ledger's verdict on the wallet's signature (it accepts one marker value,
 * where the real wallet runs __check_auth). The service-role client is the
 * fake the SEP-10 route test uses. Which check refuses which forgery is
 * tested in lib/stellar/sep45.test.ts; here, that every refusal is a 400 with
 * one message. Keys and contract IDs are generated or made up.
 */

const server = Keypair.random();
const CONTRACT = StrKey.encodeContract(Buffer.alloc(32, 7));
const WALLET = StrKey.encodeContract(Buffer.alloc(32, 9));
const LEDGER = 5000;
const ACCEPTED = xdr.ScVal.scvSymbol("accepted");

vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://doqtri.test");
vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-secret");

const used = new Set<string>();
let nonceError: { message: string } | null = null;
let limit: { allowed: boolean; refused_by: string | null; retry_after_seconds: number } | null;
const scopes: string[] = [];
// No `from`: neither handler may look an address up, so a known and an unknown wallet are answered alike.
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

const chain = { wasm: "", down: false, simulations: 0, authMode: "" };
vi.mock("@stellar/stellar-sdk", async (original) => {
  const sdk = await original<typeof import("@stellar/stellar-sdk")>();
  class FakeServer {
    async getLedgerEntries() {
      if (chain.down) throw new Error("rpc down");
      const executable = sdk.xdr.ContractExecutable.contractExecutableWasm(Buffer.from(chain.wasm, "hex"));
      const instance = sdk.xdr.ScVal.scvContractInstance(new sdk.xdr.ScContractInstance({ executable, storage: null }));
      return { entries: [{ val: { contractData: () => ({ val: () => instance }) } }] };
    }
    async getLatestLedger() {
      if (chain.down) throw new Error("rpc down");
      return { sequence: LEDGER };
    }
    async simulateTransaction(tx: { toXDR(): string }, _resources: unknown, authMode: string) {
      if (chain.down) throw new Error("rpc down");
      chain.simulations += 1;
      chain.authMode = authMode;
      const auth = sdk.xdr.TransactionEnvelope.fromXDR(tx.toXDR(), "base64").v1().tx().operations()[0].body().invokeHostFunctionOp().auth();
      const wallet = auth.find((entry) => sdk.Address.fromScAddress(entry.credentials().address().address()).toString().startsWith("C"));
      const accepted = wallet?.credentials().address().signature().toXDR().equals(sdk.xdr.ScVal.scvSymbol("accepted").toXDR());
      return accepted
        ? { transactionData: {}, result: { auth: [], retval: sdk.xdr.ScVal.scvVoid() } }
        : { error: "HostError: Error(Auth, InvalidAction)" };
    }
  }
  return { ...sdk, rpc: { ...sdk.rpc, Server: FakeServer } };
});

const { GET, POST, OPTIONS } = await import("./route");
const { WEB_AUTH_WASM_HASH } = await import("@/lib/stellar/sep45");
const { decodeEntries, encodeEntries } = await import("@/lib/stellar/sep45-entries");
const { verifyWebAuthToken, bindingHash, BINDING_COOKIE } = await import("@/lib/web-auth");

const URL_BASE = "https://doqtri.test/api/auth/sep45";
const INVALID = "The provided authorization entries are not valid.";
const get = (query: string, headers: Record<string, string> = {}) => GET(new Request(`${URL_BASE}?${query}`, { headers }));
const postJson = (body: unknown) =>
  POST(new Request(URL_BASE, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
const postForm = (authorization_entries: string) =>
  POST(
    new Request(URL_BASE, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ authorization_entries }).toString(),
    }),
  );
const errorOf = async (res: Response) => ((await res.json()) as { error: string }).error;

/** A challenge for `account`: its entries (the wallet's first) and the binding cookie value GET set. */
async function challengeFor(account = WALLET) {
  const res = await get(`account=${account}`);
  expect(res.status).toBe(200);
  const binding = res.headers.get("set-cookie")!.match(new RegExp(`${BINDING_COOKIE}=([^;]+)`))![1];
  const body = (await res.json()) as { authorization_entries: string; network_passphrase: string };
  expect(body.network_passphrase).toBe(Networks.TESTNET);
  return { entries: decodeEntries(body.authorization_entries)!, binding };
}
/** The entries with the wallet's signature set, as the ledger's stand-in accepts it or not. */
function walletSigns(entries: xdr.SorobanAuthorizationEntry[], signature: xdr.ScVal = ACCEPTED): string {
  entries[0].credentials().address().signature(signature);
  return encodeEntries(entries);
}

beforeEach(() => {
  vi.stubEnv("STELLAR_WEB_AUTH_SEP45", "1");
  vi.stubEnv("STELLAR_WEB_AUTH_SIGNING_KEY", server.publicKey());
  vi.stubEnv("STELLAR_WEB_AUTH_SIGNING_SECRET", server.secret());
  vi.stubEnv("STELLAR_WEB_AUTH_CONTRACT_ID", CONTRACT);
  vi.stubEnv("VERCEL_URL", "doqtri-abc123.vercel.app");
  used.clear();
  nonceError = null;
  limit = { allowed: true, refused_by: null, retry_after_seconds: 0 };
  scopes.length = 0;
  Object.assign(chain, { wasm: WEB_AUTH_WASM_HASH, down: false, simulations: 0, authMode: "" });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("GET /api/auth/sep45", () => {
  it("refuses a web-auth contract that does not run the reference wasm, and an unreadable RPC", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    // Its own contract ID: a contract seen running the reference wasm is remembered.
    vi.stubEnv("STELLAR_WEB_AUTH_CONTRACT_ID", StrKey.encodeContract(Buffer.alloc(32, 8)));
    chain.wasm = "ed".repeat(32);
    expect((await get(`account=${WALLET}`)).status).toBe(503);
    chain.down = true;
    expect((await get(`account=${WALLET}`)).status).toBe(503);
  });

  it("answers two entries for a C… account with CORS, no caching and the binding cookie", async () => {
    const res = await get(`account=${WALLET}&home_domain=doqtri.test&client_domain=wallet.example`);
    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const cookie = res.headers.get("set-cookie")!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);

    const { authorization_entries } = (await res.json()) as { authorization_entries: string };
    const entries = decodeEntries(authorization_entries)!;
    expect(entries.map((e) => Address.fromScAddress(e.credentials().address().address()).toString())).toEqual([WALLET, server.publicKey()]);
    // client_domain is ignored: the arguments carry no client_domain keys.
    const keys = entries[0].rootInvocation().function().contractFn().args()[0].map()!.map((m) => m.key().sym().toString());
    expect(keys).toEqual(["account", "home_domain", "nonce", "web_auth_domain", "web_auth_domain_account"]);
    expect(scopes).toEqual(["sep45-challenge"]);
  });

  it("signs a preview's challenge for the preview's own host", async () => {
    const res = await get(`account=${WALLET}`, { host: "doqtri-abc123.vercel.app" });
    const { authorization_entries } = (await res.json()) as { authorization_entries: string };
    const args = decodeEntries(authorization_entries)![0].rootInvocation().function().contractFn().args()[0].map()!;
    const value = (key: string) => args.find((m) => m.key().sym().toString() === key)!.val().str().toString();
    expect(value("home_domain")).toBe("doqtri-abc123.vercel.app");
    expect(value("web_auth_domain")).toBe("doqtri-abc123.vercel.app");
  });

  it("answers 400 for a G… account (pointing at SEP-10), a malformed account, or another home_domain", async () => {
    const classic = await get(`account=${Keypair.random().publicKey()}`);
    expect(classic.status).toBe(400);
    expect(await errorOf(classic)).toMatch(/SEP-10/);
    expect((await get("")).status).toBe(400);
    expect((await get("account=CNOTACONTRACT")).status).toBe(400);
    expect((await get(`account=${WALLET}&home_domain=evil.test`)).status).toBe(400);
  });

  it("is 404 while SEP-45 is off, and 503 without the key pair or the contract ID", async () => {
    vi.stubEnv("STELLAR_WEB_AUTH_SEP45", "");
    expect((await get(`account=${WALLET}`)).status).toBe(404);
    expect((await postJson({ authorization_entries: "x" })).status).toBe(404);

    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("STELLAR_WEB_AUTH_SEP45", "1");
    vi.stubEnv("STELLAR_WEB_AUTH_CONTRACT_ID", "");
    expect((await get(`account=${WALLET}`)).status).toBe(503);
    vi.stubEnv("STELLAR_WEB_AUTH_CONTRACT_ID", CONTRACT);
    vi.stubEnv("STELLAR_WEB_AUTH_SIGNING_SECRET", Keypair.random().secret());
    expect((await get(`account=${WALLET}`)).status).toBe(503);
    expect((await postJson({ authorization_entries: "x" })).status).toBe(503);
  });

  it("is rate-limited under its own scopes: 429 with Retry-After, 503 when the count cannot be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    limit = { allowed: false, refused_by: "client", retry_after_seconds: 42 };
    const res = await get(`account=${WALLET}`);
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("42");
    expect((await postJson({ authorization_entries: "x" })).status).toBe(429);
    expect(scopes).toEqual(["sep45-challenge", "sep45-token"]);

    limit = null;
    expect((await get(`account=${WALLET}`)).status).toBe(503);
  });

  it("answers the CORS preflight", () => {
    const res = OPTIONS();
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Methods")).toContain("POST");
  });
});

describe("POST /api/auth/sep45", () => {
  it("answers a token once the ledger accepts the wallet's signature: sub the account, bnd the binding", async () => {
    const { entries, binding } = await challengeFor();
    const res = await postJson({ authorization_entries: walletSigns(entries) });
    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    const { token } = (await res.json()) as { token: string };
    const checked = verifyWebAuthToken(token, { iss: "https://doqtri.test/api/auth/sep45" }, "service-role-secret");
    expect(checked).toMatchObject({ ok: true, claims: { sub: WALLET, bnd: bindingHash(binding).toString("hex") } });
    // Authorization was enforced, not recorded.
    expect(chain.authMode).toBe("enforce");
    // A SEP-10 token check refuses it: the issuer is the SEP-45 endpoint.
    expect(verifyWebAuthToken(token, { iss: "https://doqtri.test/api/auth/sep10" }, "service-role-secret")).toMatchObject({ ok: false });
  });

  it("accepts a wallet signature that expires sooner than the server's own", async () => {
    const { entries } = await challengeFor();
    const [wallet, own] = entries.map((e) => e.credentials().address());
    // The app signs for about a minute of ledgers; the server's entry lasts the challenge's 15 minutes.
    wallet.signatureExpirationLedger(LEDGER + 12);
    expect(own.signatureExpirationLedger()).toBeGreaterThan(LEDGER + 12);
    expect((await postJson({ authorization_entries: walletSigns(entries) })).status).toBe(200);
  });

  it("takes the form-encoded body SEP-45 also allows", async () => {
    const res = await postForm(walletSigns((await challengeFor()).entries));
    expect(res.status).toBe(200);
    expect(await res.json()).toHaveProperty("token");
  });

  it("accepts each challenge once", async () => {
    const signed = walletSigns((await challengeFor()).entries);
    expect((await postJson({ authorization_entries: signed })).status).toBe(200);
    const replay = await postForm(signed);
    expect(replay.status).toBe(400);
    expect(await errorOf(replay)).toMatch(/already been used/);
  });

  it("refuses a missing or invalid wallet signature, and the same challenge still works once signed", async () => {
    const { entries } = await challengeFor();
    const unsigned = await postJson({ authorization_entries: encodeEntries(entries) });
    expect(unsigned.status).toBe(400);
    expect(await errorOf(unsigned)).toBe(INVALID);
    const wrong = await postJson({ authorization_entries: walletSigns(entries, xdr.ScVal.scvSymbol("forged")) });
    expect(wrong.status).toBe(400);
    expect(await errorOf(wrong)).toBe(INVALID);
    expect(chain.simulations).toBe(2);
    // A refused attempt does not spend the nonce.
    expect((await postJson({ authorization_entries: walletSigns(entries) })).status).toBe(200);
  });

  it("refuses a missing server signature and any change to what the server signed, without simulating", async () => {
    const tamper = async (change: (entries: xdr.SorobanAuthorizationEntry[]) => void) => {
      const { entries } = await challengeFor();
      entries[0].credentials().address().signature(ACCEPTED);
      change(entries);
      const res = await postJson({ authorization_entries: encodeEntries(entries) });
      expect(res.status).toBe(400);
      expect(await errorOf(res)).toBe(INVALID);
    };
    const call = (entry: xdr.SorobanAuthorizationEntry) => entry.rootInvocation().function().contractFn();
    const setArg = (entry: xdr.SorobanAuthorizationEntry, key: string, value: string) =>
      call(entry).args()[0].map()!.find((m) => m.key().sym().toString() === key)!.val(xdr.ScVal.scvString(value));

    // No server signature at all.
    await tamper((e) => e[1].credentials().address().signature(xdr.ScVal.scvVoid()));
    // Another contract, another function, in both entries.
    await tamper((e) => e.forEach((entry) => call(entry).contractAddress(Address.fromString(WALLET).toScAddress())));
    await tamper((e) => e.forEach((entry) => call(entry).functionName("transfer")));
    // Another home domain, web auth domain, account or nonce.
    await tamper((e) => e.forEach((entry) => setArg(entry, "home_domain", "evil.test")));
    await tamper((e) => e.forEach((entry) => setArg(entry, "web_auth_domain", "evil.test")));
    await tamper((e) => e.forEach((entry) => setArg(entry, "account", StrKey.encodeContract(Buffer.alloc(32, 3)))));
    await tamper((e) => e.forEach((entry) => setArg(entry, "nonce", "0")));
    // The wallet's entry alone, and the server's entry twice.
    await tamper((e) => e.pop());
    await tamper((e) => e.splice(0, 1, e[1]));
    expect(chain.simulations).toBe(0);
  });

  it("refuses an expired challenge", async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 7), toFake: ["Date"] });
    const signed = walletSigns((await challengeFor()).entries);
    vi.setSystemTime(Date.now() + 15 * 60_000 + 1000);
    const res = await postJson({ authorization_entries: signed });
    expect(res.status).toBe(400);
    expect(await errorOf(res)).toMatch(/expired/);
    expect(chain.simulations).toBe(0);
  });

  it("refuses missing entries and garbage", async () => {
    expect((await postJson({})).status).toBe(400);
    expect((await postJson({ authorization_entries: "AAAA" })).status).toBe(400);
    expect((await postForm("not entries")).status).toBe(400);
  });

  it("fails closed with 503 when the RPC cannot simulate or the nonce cannot be recorded", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const signed = walletSigns((await challengeFor()).entries);
    chain.down = true;
    expect((await postJson({ authorization_entries: signed })).status).toBe(503);
    chain.down = false;
    nonceError = { message: "relation does not exist" };
    expect((await postJson({ authorization_entries: signed })).status).toBe(503);
  });
});
