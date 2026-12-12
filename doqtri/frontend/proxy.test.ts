import { NextRequest } from "next/server";
import { getRedirectUrl, getRewrittenUrl, isRewrite, unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * proxy.ts and the promo portal (DOQ-50): once the promo ends, /promo is
 * rewritten to a path no route matches, so everyone gets a real 404 status
 * rather than a 200 streamed behind the root loading.tsx.
 */

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  /** mindmap_share_live()'s answer by token, or an error for every token. */
  liveTokens: new Set<string>(),
  rpcError: null as { message: string } | null,
  rpcCalls: [] as [string, unknown][],
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: { getUser: async () => ({ data: { user: state.user } }) },
    rpc: async (name: string, args: { p_token: string }) => {
      state.rpcCalls.push([name, args]);
      if (state.rpcError) return { data: null, error: state.rpcError };
      return { data: state.liveTokens.has(args.p_token), error: null };
    },
  }),
}));
// A copy of the promo's config, so the flag can be set whatever lib/promo.ts says.
vi.mock("@/lib/promo", async (original) => {
  const actual = await original<typeof import("@/lib/promo")>();
  return { ...actual, MINDMAP_PROMO: { ...actual.MINDMAP_PROMO } };
});

const { ENDED_PROMO_REWRITE, MINDMAP_PROMO } = await import("@/lib/promo");
const { SHARE_GONE_HEADER, SHARE_NOT_FOUND_REWRITE } = await import("@/lib/mindmap-share");
const { proxy, config } = await import("./proxy");

const ORIGIN = "https://doqtri.test";
const visit = (path: string) => proxy(new NextRequest(`${ORIGIN}${path}`));

function setPromoActive(active: boolean) {
  (MINDMAP_PROMO as { active: boolean }).active = active;
}

const VISITORS: [string, { id: string } | null][] = [
  ["signed out", null],
  ["signed in", { id: "00000000-0000-4000-8000-000000000003" }],
];

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://supabase.test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
});

describe.each(VISITORS)("a visitor %s at /promo", (_label, user) => {
  beforeEach(() => {
    state.user = user;
  });

  it("is rewritten to a path no route matches while the promo is off", async () => {
    setPromoActive(false);
    const res = await visit("/promo");
    expect(isRewrite(res)).toBe(true);
    expect(getRewrittenUrl(res)).toBe(`${ORIGIN}${ENDED_PROMO_REWRITE}`);
  });

  it("reaches the portal while the promo is on", async () => {
    setPromoActive(true);
    const res = await visit("/promo");
    expect(isRewrite(res)).toBe(false);
    expect(getRedirectUrl(res)).toBeNull();
  });
});

describe("the rewrite target", () => {
  it("is a private (underscore) path, which the app router never routes", () => {
    expect(ENDED_PROMO_REWRITE).toMatch(/^\/_[a-z-]+$/);
  });
});

describe.each(VISITORS)("a visitor %s at /m/<token> (WP-4.7, DOQ-53)", (_label, user) => {
  const LIVE = "AbCdEfGhIjKlMnOpQrStUvWxYz012345";

  beforeEach(() => {
    state.user = user;
    state.liveTokens = new Set([LIVE]);
    state.rpcError = null;
    state.rpcCalls = [];
  });

  it("reaches the page for a live link, never redirected to sign in, and not indexed", async () => {
    const res = await visit(`/m/${LIVE}`);
    expect(isRewrite(res)).toBe(false);
    expect(getRedirectUrl(res)).toBeNull();
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(res.headers.get(`x-middleware-request-${SHARE_GONE_HEADER}`)).toBeNull();
    expect(state.rpcCalls).toEqual([["mindmap_share_live", { p_token: LIVE }]]);
  });

  it("is rewritten to a 404 path for an unknown or revoked token", async () => {
    const res = await visit("/m/UnknownLinkToken_0123456789ab");
    expect(isRewrite(res)).toBe(true);
    expect(getRewrittenUrl(res)).toBe(`${ORIGIN}${SHARE_NOT_FOUND_REWRITE}`);
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    // app/not-found.tsx reads it to say the link expired (DOQ-73).
    expect(res.headers.get(`x-middleware-request-${SHARE_GONE_HEADER}`)).toBe("1");
  });

  it.each(["/m/short", `/m/${LIVE}/extra`, `/m/${LIVE}%3F`, "/m/has%20spaces-in-it_0123456789"])("is rewritten without asking for %s", async (path) => {
    const res = await visit(path);
    expect(getRewrittenUrl(res)).toBe(`${ORIGIN}${SHARE_NOT_FOUND_REWRITE}`);
    expect(state.rpcCalls).toEqual([]);
  });

  it("treats a failed check as unknown: a 404, never the page", async () => {
    state.rpcError = { message: "down" };
    const res = await visit(`/m/${LIVE}`);
    expect(getRewrittenUrl(res)).toBe(`${ORIGIN}${SHARE_NOT_FOUND_REWRITE}`);
  });
});

describe("the public link status endpoint (WP-4.7, DOQ-54)", () => {
  it("is never run through the proxy, so a signed-out caller is never redirected", () => {
    expect(unstable_doesMiddlewareMatch({ config, url: "/api/mindmap-links/status" })).toBe(false);
  });

  it("while the shared page still is", () => {
    expect(unstable_doesMiddlewareMatch({ config, url: "/m/AbCdEfGhIjKlMnOpQrStUvWxYz012345" })).toBe(true);
  });

  it("answers an expired link at /m/<token> with the 404 rewrite, as mindmap_share_live() says it is not live", async () => {
    state.user = null;
    state.liveTokens = new Set();
    state.rpcError = null;
    state.rpcCalls = [];
    const res = await visit("/m/ExpiredLinkToken_0123456789");
    expect(getRewrittenUrl(res)).toBe(`${ORIGIN}${SHARE_NOT_FOUND_REWRITE}`);
    expect(state.rpcCalls).toEqual([["mindmap_share_live", { p_token: "ExpiredLinkToken_0123456789" }]]);
  });
});

describe("the SEP-1 stellar.toml (WP-4.8, DOQ-60)", () => {
  it("is never run through the proxy, so a signed-out wallet is never redirected", () => {
    expect(unstable_doesMiddlewareMatch({ config, url: "/.well-known/stellar.toml" })).toBe(false);
  });

  // The matcher excludes ".well-known/" with its slash: the bare folder has no
  // route, so it stays proxied (and a signed-out visitor goes to the landing).
  it("still runs on /.well-known itself, without the slash", () => {
    expect(unstable_doesMiddlewareMatch({ config, url: "/.well-known" })).toBe(true);
  });

  // The path is normalised before the matcher sees it, so "../" cannot use the
  // exclusion to reach a signed-in page without the proxy.
  it("still runs on a path that only starts with /.well-known/ before normalising", () => {
    expect(unstable_doesMiddlewareMatch({ config, url: "/.well-known/../vault" })).toBe(true);
  });
});

describe("the embeddable proof card (WP-4.8, DOQ-72)", () => {
  it("is never run through the proxy, so it sets no cookie and never redirects", () => {
    expect(unstable_doesMiddlewareMatch({ config, url: "/embed/d/1ddab12a-1b57-49c6-8a32-558ca51deeec" })).toBe(false);
    expect(unstable_doesMiddlewareMatch({ config, url: "/embed/d/1ddab12a-1b57-49c6-8a32-558ca51deeec?theme=light" })).toBe(false);
  });

  it("is not a way around the proxy after normalising", () => {
    expect(unstable_doesMiddlewareMatch({ config, url: "/embed/../vault" })).toBe(true);
  });

  it("leaves a path that only starts with the same letters proxied", () => {
    expect(unstable_doesMiddlewareMatch({ config, url: "/embedded" })).toBe(true);
  });
});

describe("a signed-out visitor at a vault page (WP-1.7, DOQ-69)", () => {
  beforeEach(() => {
    state.user = null;
  });

  it("is sent from /vault/templates to sign in, then back", async () => {
    expect(getRedirectUrl(await visit("/vault/templates"))).toBe(`${ORIGIN}/login?next=%2Fvault%2Ftemplates`);
  });

  it("keeps the page's query in ?next=", async () => {
    expect(getRedirectUrl(await visit("/vault/abc-123/mindmap?focus=h2"))).toBe(
      `${ORIGIN}/login?next=%2Fvault%2Fabc-123%2Fmindmap%3Ffocus%3Dh2`,
    );
  });

  // The vault is sign-in's default, so no ?next= is needed.
  it("is sent from /vault to plain sign-in", async () => {
    expect(getRedirectUrl(await visit("/vault"))).toBe(`${ORIGIN}/login`);
  });

  // Only /vault and the paths under it: not every path that starts with the word.
  it("still goes to the landing from a path that only starts with /vault", async () => {
    expect(getRedirectUrl(await visit("/vaulted"))).toBe(`${ORIGIN}/`);
  });

  // Admin pages stay hidden: no sign-in prompt that would show they exist.
  it("still goes to the landing from an admin page", async () => {
    expect(getRedirectUrl(await visit("/admin/ops"))).toBe(`${ORIGIN}/`);
    expect(getRedirectUrl(await visit("/admin/referrals/payouts"))).toBe(`${ORIGIN}/`);
  });

  // The page itself explains an expired or used reset link (DOQ-75).
  it("may open /reset-password", async () => {
    expect(getRedirectUrl(await visit("/reset-password"))).toBeNull();
  });
});

describe("a signed-in visitor sent back from sign-in (WP-1.7, DOQ-69)", () => {
  beforeEach(() => {
    state.user = { id: "00000000-0000-4000-8000-000000000003" };
  });

  it("lands on the vault page in ?next=", async () => {
    expect(getRedirectUrl(await visit("/login?next=%2Fvault%2Ftemplates"))).toBe(`${ORIGIN}/vault/templates`);
  });

  // safeNextPath keeps ?next= on this site: anything else falls back to the vault.
  it.each(["https://evil.example/vault", "//evil.example/vault", "javascript:alert(1)"])(
    "goes to the vault, not to %s",
    async (next) => {
      expect(getRedirectUrl(await visit(`/login?next=${encodeURIComponent(next)}`))).toBe(`${ORIGIN}/vault`);
    },
  );
});
