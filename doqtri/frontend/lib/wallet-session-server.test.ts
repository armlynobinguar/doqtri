import { beforeEach, describe, expect, it, vi } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";

/*
 * openWalletSession (lib/wallet-session-server.ts): the wallet user
 * create/repair logic both sign-in paths share. Supabase is a fake holding
 * one auth user and the wallet_accounts mapping; the rule under test is that
 * only a user this code made is ever adopted.
 */

vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-secret");
vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://supabase.test");

type FakeUser = { id: string; email: string; password: string; app_metadata: Record<string, unknown> };
let users: FakeUser[] = [];
let mapping: Record<string, string> = {};

const session = (user: FakeUser) => ({ access_token: `access-${user.id}`, refresh_token: `refresh-${user.id}`, user });

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {
      signInWithPassword: async ({ email, password }: { email: string; password: string }) => {
        const user = users.find((u) => u.email === email && u.password === password);
        return { data: { session: user ? session(user) : null } };
      },
    },
  }),
}));

const admin = {
  from: () => ({
    select: () => ({
      eq: (_col: string, address: string) => ({
        maybeSingle: async () => ({ data: mapping[address] ? { user_id: mapping[address] } : null }),
      }),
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
    },
  },
};
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: () => admin }));

const { openWalletSession } = await import("./wallet-session-server");
const { walletEmail, walletPassword } = await import("./wallet-auth");

const address = Keypair.random().publicKey();

beforeEach(() => {
  users = [];
  mapping = {};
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
