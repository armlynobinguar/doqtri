import { beforeEach, describe, expect, it, vi } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { createWalletChallenge } from "@/lib/wallet-challenge";

/*
 * POST /api/auth/wallet, the SEP-53 path, after its user logic moved to
 * openWalletSession (stubbed here; lib/wallet-session-server.test.ts tests
 * it) and with each challenge usable once (DOQ-65).
 */

const SECRET = "service-role-secret";
vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", SECRET);

const used = new Set<string>();
let nonceError: { message: string } | null = null;
const admin = {
  rpc: async (_name: string, args: { p_key: string }) => {
    if (nonceError) return { data: null, error: nonceError };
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

const wallet = Keypair.random();
const ask = (body: unknown) =>
  POST(new Request("http://localhost/api/auth/wallet", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));

function signed(keypair = wallet) {
  const { message, token } = createWalletChallenge(wallet.publicKey(), SECRET);
  return { address: wallet.publicKey(), token, signature: Buffer.from(keypair.signMessage(message)).toString("base64") };
}

beforeEach(() => {
  used.clear();
  opened.length = 0;
  nonceError = null;
});

describe("POST /api/auth/wallet (SEP-53)", () => {
  it("opens the wallet's session for a signed challenge", async () => {
    const res = await ask(signed());
    expect(res.status).toBe(200);
    expect(opened).toEqual([wallet.publicKey()]);
  });

  it("accepts each challenge once: a replayed token and signature get 401", async () => {
    const body = signed();
    expect((await ask(body)).status).toBe(200);
    const replay = await ask(body);
    expect(replay.status).toBe(401);
    expect(((await replay.json()) as { error: string }).error).toMatch(/already used/);
    expect(opened).toEqual([wallet.publicKey()]);
  });

  it("refuses an address alone, another key's signature, a bad address and bad JSON", async () => {
    expect((await ask({ address: wallet.publicKey() })).status).toBe(401);
    expect((await ask(signed(Keypair.random()))).status).toBe(401);
    expect((await ask({ ...signed(), address: "GNOTAKEY" })).status).toBe(400);
    expect((await ask("{")).status).toBe(400);
    expect(opened).toEqual([]);
  });

  it("fails closed with 503 when the challenge cannot be recorded", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    nonceError = { message: "function does not exist" };
    expect((await ask(signed())).status).toBe(503);
    expect(opened).toEqual([]);
  });
});
