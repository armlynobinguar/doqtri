import { beforeEach, describe, expect, it, vi } from "vitest";
import { Keypair, StrKey } from "@stellar/stellar-sdk";

/*
 * openWalletSession (lib/wallet-session-server.ts): the wallet user
 * create/repair logic both sign-in paths share. Supabase is a fake holding
 * one auth user and the wallet_accounts mapping; the rule under test is that
 * only a user this code made is ever adopted.
 */

vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-secret");
vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://supabase.test");

type FakeUser = { id: string; email: string; password: string; app_metadata: Record<string, unknown>; email_confirmed_at?: string };
let users: FakeUser[] = [];
let mapping: Record<string, string> = {};
// Passkey wallets (smart_wallets on testnet): address → owner's user id.
let smartWallets: Record<string, string> = {};
let smartWalletsError: { message: string } | null = null;
// The one-time links generateLink made: token hash → the user it signs in.
let links: Record<string, FakeUser> = {};
let verified: string[] = [];
let banned = false;
// A Supabase call that fails for no reason of the user's: "getUserById", "generateLink" or "verifyOtp".
let failing: string | null = null;
const TRANSIENT = { code: "unexpected_failure", status: 500, message: "down" };
// The session verifyOtp answers, when it is not the link's own user.
let otpUser: FakeUser | null = null;

const session = (user: FakeUser) => ({ access_token: `access-${user.id}`, refresh_token: `refresh-${user.id}`, user });

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {
      signInWithPassword: async ({ email, password }: { email: string; password: string }) => {
        const user = users.find((u) => u.email === email && u.password === password);
        return { data: { session: user ? session(user) : null } };
      },
      verifyOtp: async ({ token_hash, type }: { token_hash: string; type: string }) => {
        verified.push(token_hash);
        if (failing === "verifyOtp") return { data: { session: null }, error: TRANSIENT };
        if (banned) return { data: { session: null }, error: { code: "user_banned", status: 403, message: "User is banned" } };
        const user = type === "magiclink" ? (otpUser ?? links[token_hash]) : undefined;
        return { data: { session: user ? session(user) : null }, error: null };
      },
    },
  }),
}));

const admin = {
  from: (table: string) => ({
    select: () => ({
      eq: (_col: string, value: string) =>
        table === "smart_wallets"
          ? {
              // .eq("network", …).eq("address", …)
              eq: (_address: string, address: string) => ({
                maybeSingle: async () => ({
                  data: value === "testnet" && smartWallets[address] ? { user_id: smartWallets[address] } : null,
                  error: smartWalletsError,
                }),
              }),
            }
          : { maybeSingle: async () => ({ data: mapping[value] ? { user_id: mapping[value] } : null }) },
    }),
    upsert: async (row: { address: string; user_id: string }) => {
      mapping[row.address] ??= row.user_id;
      return { error: null };
    },
  }),
  auth: {
    admin: {
      createUser: async (attrs: { email: string; password: string; app_metadata: Record<string, unknown> }) => {
        if (users.some((u) => u.email === attrs.email)) {
          return { data: { user: null }, error: { message: "A user with this email address has already been registered", status: 422 } };
        }
        const user = { id: `u${users.length + 1}`, ...attrs };
        users.push(user);
        return { data: { user }, error: null };
      },
      updateUserById: async (id: string, attrs: Partial<FakeUser>) => {
        const user = users.find((u) => u.id === id)!;
        Object.assign(user, attrs, { app_metadata: { ...user.app_metadata, ...attrs.app_metadata } });
        return { error: null };
      },
      listUsers: async () => ({ data: { users }, error: null }),
      getUserById: async (id: string) => {
        if (failing === "getUserById") return { data: { user: null }, error: TRANSIENT };
        const user = users.find((u) => u.id === id) ?? null;
        return { data: { user }, error: user ? null : { code: "user_not_found", status: 404, message: "User not found" } };
      },
      // As Supabase does: a magic link for an address it does not know signs that address up.
      generateLink: async ({ email }: { type: string; email: string }) => {
        if (failing === "generateLink") return { data: { properties: null, user: null }, error: TRANSIENT };
        let user = users.find((u) => u.email === email);
        if (!user) {
          user = { id: `signed-up-${users.length + 1}`, email, password: "", app_metadata: {} };
          users.push(user);
        }
        const hashed_token = `hash-${Object.keys(links).length + 1}`;
        links[hashed_token] = user;
        return { data: { properties: { hashed_token }, user }, error: null };
      },
    },
  },
};
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: () => admin }));

const { openSmartWalletSession, openWalletSession } = await import("./wallet-session-server");
const { walletEmail, walletPassword } = await import("./wallet-auth");

const address = Keypair.random().publicKey();

beforeEach(() => {
  users = [];
  mapping = {};
  smartWallets = {};
  smartWalletsError = null;
  links = {};
  verified = [];
  banned = false;
  failing = null;
  otpUser = null;
});

describe("openWalletSession", () => {
  it("creates the wallet's user on first sign-in and opens its session", async () => {
    const res = await openWalletSession(address);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ address, access_token: "access-u1", refresh_token: "refresh-u1" });
    expect(users[0]).toMatchObject({ email: walletEmail(address), app_metadata: { doqtri_wallet: address } });
    expect(mapping[address]).toBe("u1");
  });

  it("opens the same existing wallet user every time", async () => {
    users.push({ id: "u7", email: walletEmail(address), password: walletPassword(address), app_metadata: { doqtri_wallet: address } });
    for (let i = 0; i < 2; i++) {
      const res = await openWalletSession(address);
      expect(((await res.json()) as { access_token: string }).access_token).toBe("access-u7");
    }
    expect(users).toHaveLength(1);
  });

  it("repairs a mapped wallet user whose password no longer matches", async () => {
    users.push({ id: "u7", email: walletEmail(address), password: "rotated", app_metadata: {} });
    mapping[address] = "u7";
    const res = await openWalletSession(address);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { access_token: string }).access_token).toBe("access-u7");
  });

  it("refuses a foreign user someone registered at the wallet's email, never adopting it", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    users.push({ id: "u9", email: walletEmail(address), password: "theirs", app_metadata: {} });
    const res = await openWalletSession(address);
    expect(res.status).toBe(409);
    expect(users[0].password).toBe("theirs");
  });
});

/*
 * openSmartWalletSession (SEP-45, DOQ-66): a passkey wallet opens the session
 * of the email account that owns it, and nothing else. Made-up contract IDs.
 */
describe("openSmartWalletSession", () => {
  const wallet = StrKey.encodeContract(Buffer.alloc(32, 9));
  const owner: FakeUser = {
    id: "owner",
    email: "owner@example.test",
    password: "only-the-owner-knows",
    app_metadata: {},
    email_confirmed_at: "2026-01-01T00:00:00Z",
  };

  beforeEach(() => {
    users.push({ ...owner });
    smartWallets[wallet] = owner.id;
  });

  it("opens the owner's session with a one-time link, without touching the owner's password", async () => {
    const res = await openSmartWalletSession(wallet);
    expect(res?.status).toBe(200);
    expect(await res!.json()).toEqual({ address: wallet, access_token: "access-owner", refresh_token: "refresh-owner" });
    expect(verified).toEqual(["hash-1"]);
    expect(users).toEqual([owner]);
  });

  it("answers null for an address that is nobody's wallet, and makes no link or user", async () => {
    expect(await openSmartWalletSession(StrKey.encodeContract(Buffer.alloc(32, 3)))).toBeNull();
    expect(links).toEqual({});
    expect(users).toHaveLength(1);
  });

  it("answers null when the owner's account is gone or banned", async () => {
    users = [];
    expect(await openSmartWalletSession(wallet)).toBeNull();
    expect(links).toEqual({});

    users.push({ ...owner });
    banned = true;
    expect(await openSmartWalletSession(wallet)).toBeNull();
  });

  it("answers 503, never null, when a Supabase call fails for no reason of the user's", async () => {
    for (const call of ["getUserById", "generateLink", "verifyOtp"]) {
      failing = call;
      expect((await openSmartWalletSession(wallet))?.status, call).toBe(503);
    }
  });

  it("refuses an owner whose email is not confirmed, before any link exists that would confirm it", async () => {
    users[0].email_confirmed_at = undefined;
    expect(await openSmartWalletSession(wallet)).toBeNull();
    expect(links).toEqual({});
    expect(verified).toEqual([]);
  });

  it("never signs in a user the link signed up instead of the owner", async () => {
    // The owner's email changes between the two reads: the link is then for a new user at the old address.
    vi.spyOn(admin.auth.admin, "getUserById").mockResolvedValueOnce({
      data: { user: { ...owner, email: "old@example.test" } },
      error: null,
    });
    const res = await openSmartWalletSession(wallet);
    expect(res?.status).toBe(503);
    expect(verified).toEqual([]);
  });

  it("answers 503 when the session is another user's, or there is none", async () => {
    otpUser = { id: "someone-else", email: "other@example.test", password: "", app_metadata: {} };
    expect((await openSmartWalletSession(wallet))?.status).toBe(503);

    otpUser = null;
    links = {};
    vi.spyOn(admin.auth.admin, "generateLink").mockResolvedValueOnce({
      data: { properties: { hashed_token: "unknown-hash" }, user: users[0] },
      error: null,
    });
    expect((await openSmartWalletSession(wallet))?.status).toBe(503);
  });

  it("answers 503 when the wallet cannot be looked up", async () => {
    smartWalletsError = { message: "down" };
    expect((await openSmartWalletSession(wallet))?.status).toBe(503);
    expect(links).toEqual({});
  });
});
