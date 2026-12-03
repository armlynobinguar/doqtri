import { beforeEach, describe, expect, it, vi } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";

/*
 * POST /api/auth/wallet/session (WP-4.8, DOQ-65): a SEP-10 token buys the
 * wallet's Supabase session once. openWalletSession (the create/repair logic
 * shared with the SEP-53 route) is stubbed: this pins which address reaches it.
 */

vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://doqtri.test");
vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-secret");

const used = new Set<string>();
const admin = {
  rpc: async (_name: string, args: { p_key: string }) => {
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
const { signWebAuthToken } = await import("@/lib/web-auth");

const ISS = "https://doqtri.test/api/auth/sep10";
const wallet = Keypair.random().publicKey();
const ask = (body: unknown) =>
  POST(new Request("https://doqtri.test/api/auth/wallet/session", { method: "POST", body: JSON.stringify(body) }));

beforeEach(() => {
  used.clear();
  opened.length = 0;
});

describe("POST /api/auth/wallet/session", () => {
  it("opens the session of the token's sub, once", async () => {
    const { token } = signWebAuthToken({ iss: ISS, sub: wallet }, "service-role-secret");
    const res = await ask({ token });
    expect(res.status).toBe(200);
    expect(opened).toEqual([wallet]);

    expect((await ask({ token })).status).toBe(401);
    expect(opened).toEqual([wallet]);
  });

  it("refuses a token signed with another secret, from another issuer, expired or missing", async () => {
    const foreign = signWebAuthToken({ iss: ISS, sub: wallet }, "another-secret").token;
    const elsewhere = signWebAuthToken({ iss: "https://evil.test/api/auth/sep10", sub: wallet }, "service-role-secret").token;
    const expired = signWebAuthToken({ iss: ISS, sub: wallet }, "service-role-secret", Date.now() - 3_600_000).token;
    for (const token of [foreign, elsewhere, expired]) expect((await ask({ token })).status).toBe(401);
    expect((await ask({})).status).toBe(400);
    expect(opened).toEqual([]);
  });

  it("refuses a C… subject until SEP-45 sessions exist", async () => {
    const { token } = signWebAuthToken({ iss: ISS, sub: "CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ" }, "service-role-secret");
    expect((await ask({ token })).status).toBe(401);
    expect(opened).toEqual([]);
  });
});
