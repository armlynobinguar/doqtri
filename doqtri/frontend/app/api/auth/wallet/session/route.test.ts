import { beforeEach, describe, expect, it, vi } from "vitest";
import { Keypair, Networks, Transaction } from "@stellar/stellar-sdk";

/*
 * POST /api/auth/wallet/session (WP-4.8, DOQ-65): a SEP-10 token buys the
 * wallet's Supabase session once, and only with the binding cookie the app's
 * own GET of the challenge set. openWalletSession (the create/repair logic
 * shared with the SEP-53 route, tested in lib/wallet-session-server.test.ts)
 * is stubbed: this pins which address reaches it.
 */

vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://doqtri.test");
vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-secret");

const signing = Keypair.random();
const used = new Set<string>();
let limit: { allowed: boolean; refused_by: string | null; retry_after_seconds: number } = {
  allowed: true,
  refused_by: null,
  retry_after_seconds: 0,
};
const admin = {
  rpc: async (name: string, args: { p_key: string }) => {
    if (name === "consume_rate_limit") return { data: [limit], error: null };
    const fresh = !used.has(args.p_key);
    used.add(args.p_key);
    return { data: fresh, error: null };
  },
};
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: () => admin }));
const opened: string[] = [];
vi.mock("@/lib/wallet-session-server", () => ({
  openWalletSession: async (address: string) => {
    opened.push(address);
    return Response.json({ address, access_token: "a", refresh_token: "r" });
  },
}));

const { POST } = await import("./route");
const sep10 = await import("@/app/api/auth/sep10/route");
const { signWebAuthToken, bindingHash, BINDING_COOKIE } = await import("@/lib/web-auth");

const ISS = "https://doqtri.test/api/auth/sep10";
const SECRET = "service-role-secret";
const wallet = Keypair.random();
const BINDING = "binding-value";
const BND = bindingHash(BINDING).toString("hex");

const ask = (body: unknown, cookie: string | null = BINDING, headers: Record<string, string> = {}) =>
  POST(
    new Request("https://doqtri.test/api/auth/wallet/session", {
      method: "POST",
      headers: { ...(cookie ? { cookie: `${BINDING_COOKIE}=${cookie}` } : {}), ...headers },
      body: JSON.stringify(body),
    }),
  );
const token = (claims: { iss?: string; sub?: string; bnd?: string | null } = {}, secret = SECRET, now?: number) =>
  signWebAuthToken({ iss: ISS, sub: wallet.publicKey(), bnd: BND, ...claims }, secret, now).token;

beforeEach(() => {
  used.clear();
  opened.length = 0;
  limit = { allowed: true, refused_by: null, retry_after_seconds: 0 };
  vi.stubEnv("STELLAR_WEB_AUTH_SEP10", "1");
  vi.stubEnv("STELLAR_WEB_AUTH_SIGNING_KEY", signing.publicKey());
  vi.stubEnv("STELLAR_WEB_AUTH_SIGNING_SECRET", signing.secret());
  vi.stubEnv("VERCEL_URL", "doqtri-abc123.vercel.app");
});

describe("POST /api/auth/wallet/session", () => {
  it("app flow: GET sets the cookie, the wallet signs, the token and the cookie open the session", async () => {
    const challengeRes = await sep10.GET(new Request(`${ISS}?account=${wallet.publicKey()}`));
    const binding = challengeRes.headers.get("set-cookie")!.match(new RegExp(`${BINDING_COOKIE}=([^;]+)`))![1];
    const tx = new Transaction(((await challengeRes.json()) as { transaction: string }).transaction, Networks.TESTNET);
    tx.sign(wallet);
    const tokenRes = await sep10.POST(
      new Request(ISS, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ transaction: tx.toXDR() }) }),
    );
    const { token: issued } = (await tokenRes.json()) as { token: string };

    const res = await ask({ token: issued }, binding);
    expect(res.status).toBe(200);
    expect(opened).toEqual([wallet.publicKey()]);
  });

  it("opens each token's session once", async () => {
    const t = token();
    expect((await ask({ token: t })).status).toBe(200);
    expect((await ask({ token: t })).status).toBe(401);
    expect(opened).toEqual([wallet.publicKey()]);
  });

  it("refuses a token without the cookie, with another cookie, or with no binding (a plain SEP-10 client)", async () => {
    expect((await ask({ token: token() }, null)).status).toBe(401);
    expect((await ask({ token: token() }, "another-value")).status).toBe(401);
    expect((await ask({ token: token({ bnd: null }) })).status).toBe(401);
    expect(opened).toEqual([]);
  });

  it("refuses a token signed with another secret, from another issuer, expired or missing", async () => {
    for (const t of [
      token({}, "another-secret"),
      token({ iss: "https://evil.test/api/auth/sep10" }),
      token({}, SECRET, Date.now() - 3_600_000),
    ]) {
      expect((await ask({ token: t })).status).toBe(401);
    }
    expect((await ask({})).status).toBe(400);
    expect(opened).toEqual([]);
  });

  it("takes a token only on the host that issued it", async () => {
    const preview = token({ iss: "https://doqtri-abc123.vercel.app/api/auth/sep10" });
    expect((await ask({ token: preview })).status).toBe(401);
    expect((await ask({ token: preview }, BINDING, { host: "doqtri-abc123.vercel.app" })).status).toBe(200);
  });

  it("refuses a C… subject until SEP-45 sessions exist", async () => {
    expect((await ask({ token: token({ sub: "CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ" }) })).status).toBe(401);
    expect(opened).toEqual([]);
  });

  it("is rate-limited with 429 and Retry-After", async () => {
    limit = { allowed: false, refused_by: "global", retry_after_seconds: 7 };
    const res = await ask({ token: token() });
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("7");
    expect(opened).toEqual([]);
  });
});
