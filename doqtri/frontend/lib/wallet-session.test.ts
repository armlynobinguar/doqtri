import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * exchangeWalletSession (lib/wallet-session.ts): SEP-10 when the server
 * serves it; SEP-53 only when the challenge GET answers 404 (off) or 503
 * (not configured). A refusal later in the SEP-10 flow is an error, never a
 * silent fallback. The wallet and the browser Supabase client are stubs.
 */

const signSorobanTx = vi.fn(async () => "signed-xdr");
const signWalletMessage = vi.fn(async () => "signature");
vi.mock("@/lib/wallet", () => ({ signSorobanTx, signWalletMessage }));
const setSession = vi.fn(async () => ({ error: null }));
vi.mock("@/lib/supabase/client", () => ({ createSupabaseBrowserClient: () => ({ auth: { setSession } }) }));

const { exchangeWalletSession } = await import("./wallet-session");

const SESSION = { access_token: "a", refresh_token: "r" };
let routes: Record<string, { status: number; body: object }>;
const calls: string[] = [];

beforeEach(() => {
  calls.length = 0;
  vi.clearAllMocks();
  routes = {
    "GET /api/auth/sep10": { status: 200, body: { transaction: "challenge-xdr", network_passphrase: "Test SDF Network ; September 2015" } },
    "POST /api/auth/sep10": { status: 200, body: { token: "jwt" } },
    "POST /api/auth/wallet/session": { status: 200, body: SESSION },
    "POST /api/auth/wallet/challenge": { status: 200, body: { message: "Sign in to Doqtri", token: "t" } },
    "POST /api/auth/wallet": { status: 200, body: SESSION },
  };
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${url.split("?")[0]}`;
    calls.push(key);
    const route = routes[key];
    return new Response(JSON.stringify(route.body), { status: route.status });
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("exchangeWalletSession", () => {
  it("signs in through SEP-10 when the server serves it", async () => {
    await exchangeWalletSession("GADDRESS");
    expect(calls).toEqual(["GET /api/auth/sep10", "POST /api/auth/sep10", "POST /api/auth/wallet/session"]);
    expect(signSorobanTx).toHaveBeenCalledWith("challenge-xdr", "GADDRESS");
    expect(signWalletMessage).not.toHaveBeenCalled();
    expect(setSession).toHaveBeenCalledWith(SESSION);
  });

  it.each([404, 503])("falls back to SEP-53 when the challenge GET answers %i", async (status) => {
    routes["GET /api/auth/sep10"] = { status, body: { error: "not served" } };
    await exchangeWalletSession("GADDRESS");
    expect(calls).toEqual(["GET /api/auth/sep10", "POST /api/auth/wallet/challenge", "POST /api/auth/wallet"]);
    expect(signWalletMessage).toHaveBeenCalled();
    expect(setSession).toHaveBeenCalledWith(SESSION);
  });

  it.each([400, 429, 503])("does not fall back when the token POST answers %i", async (status) => {
    routes["POST /api/auth/sep10"] = { status, body: { error: "refused" } };
    await expect(exchangeWalletSession("GADDRESS")).rejects.toThrow("refused");
    expect(calls).toEqual(["GET /api/auth/sep10", "POST /api/auth/sep10"]);
    expect(setSession).not.toHaveBeenCalled();
  });

  it("does not fall back when the session exchange refuses", async () => {
    routes["POST /api/auth/wallet/session"] = { status: 401, body: { error: "Sign in from this site to continue." } };
    await expect(exchangeWalletSession("GADDRESS")).rejects.toThrow("Sign in from this site");
    expect(calls).not.toContain("POST /api/auth/wallet");
  });
});
