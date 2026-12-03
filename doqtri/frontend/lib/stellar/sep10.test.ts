import { afterEach, describe, expect, it, vi } from "vitest";
import { Keypair, Networks, Transaction, WebAuth } from "@stellar/stellar-sdk";
import {
  BINDING_OP,
  CHALLENGE_TIMEOUT_SECONDS,
  buildSep10Challenge,
  requestOrigin,
  sep10Config,
  verifySep10Challenge,
  type Sep10Config,
} from "./sep10";
import { bindingHash, readBindingCookie, newBinding, signWebAuthToken, verifyWebAuthToken, WEB_AUTH_TOKEN_TTL_SECONDS } from "@/lib/web-auth";

/*
 * SEP-10 (WP-4.8, DOQ-65): challenges built and verified with generated
 * keypairs, and every way a signed challenge must be refused. Sign-in takes
 * the account's master key only, funded or not, so no network is read.
 */

const SITE = "https://doqtri.test";
const server = Keypair.random();
const client = Keypair.random();
const other = Keypair.random();
const BINDING = bindingHash("binding-value");

const env = (overrides: Record<string, string | undefined> = {}) => ({
  STELLAR_WEB_AUTH_SEP10: "1",
  STELLAR_WEB_AUTH_SIGNING_KEY: server.publicKey(),
  STELLAR_WEB_AUTH_SIGNING_SECRET: server.secret(),
  ...overrides,
});

function config(site = SITE, passphrase: string = Networks.TESTNET): Sep10Config {
  const result = sep10Config(env(), site, passphrase);
  if (!result.ok) throw new Error("test config refused");
  return result.config;
}

const cfg = config();
const challenge = (c = cfg) => buildSep10Challenge(c, client.publicKey(), BINDING);

function sign(xdr: string, ...keys: Keypair[]): string {
  const tx = new Transaction(xdr, Networks.TESTNET);
  for (const key of keys) tx.sign(key);
  return tx.toXDR();
}

afterEach(() => vi.restoreAllMocks());

describe("sep10Config", () => {
  it("is off unless STELLAR_WEB_AUTH_SEP10 is 1 or true", () => {
    expect(sep10Config(env({ STELLAR_WEB_AUTH_SEP10: undefined }), SITE).ok).toBe(false);
    expect(sep10Config(env({ STELLAR_WEB_AUTH_SEP10: "0" }), SITE)).toEqual({ ok: false, reason: "off" });
    expect(sep10Config(env({ STELLAR_WEB_AUTH_SEP10: "true" }), SITE).ok).toBe(true);
  });

  it("takes the site's host as home domain and web_auth_domain, and the endpoint as issuer", () => {
    expect(cfg.homeDomain).toBe("doqtri.test");
    expect(cfg.webAuthDomain).toBe("doqtri.test");
    expect(cfg.issuer).toBe("https://doqtri.test/api/auth/sep10");
    expect(cfg.keypair.publicKey()).toBe(server.publicKey());
  });

  it("refuses a secret that is not the published key's, naming the problem but never a key", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = sep10Config(env({ STELLAR_WEB_AUTH_SIGNING_SECRET: other.secret() }), SITE);
    expect(result).toEqual({
      ok: false,
      reason: "misconfigured",
      problem: "STELLAR_WEB_AUTH_SIGNING_SECRET does not belong to STELLAR_WEB_AUTH_SIGNING_KEY",
    });
    const logged = log.mock.calls.flat().join(" ");
    expect(logged).toContain("does not belong to");
    for (const key of [other.secret(), server.secret(), server.publicKey(), other.publicKey()]) {
      expect(logged).not.toContain(key);
    }
  });

  it("refuses a missing secret or key", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(sep10Config(env({ STELLAR_WEB_AUTH_SIGNING_SECRET: undefined }), SITE)).toMatchObject({ reason: "misconfigured" });
    expect(sep10Config(env({ STELLAR_WEB_AUTH_SIGNING_KEY: "" }), SITE)).toMatchObject({ reason: "misconfigured" });
  });
});

describe("requestOrigin", () => {
  const vercel = { VERCEL_URL: "doqtri-abc123.vercel.app", VERCEL_BRANCH_URL: "doqtri-git-feature.vercel.app" };
  const host = (h?: string) => new Headers(h ? { host: h } : {});

  it("follows the host serving the request when it is this deployment's", () => {
    expect(requestOrigin(host("doqtri-abc123.vercel.app"), vercel, SITE)).toBe("https://doqtri-abc123.vercel.app");
    expect(requestOrigin(host("DOQTRI-GIT-FEATURE.vercel.app"), vercel, SITE)).toBe("https://doqtri-git-feature.vercel.app");
    expect(requestOrigin(host("doqtri.test"), vercel, SITE)).toBe(SITE);
  });

  it("falls back to SITE_URL for any other or missing host", () => {
    expect(requestOrigin(host("evil.test"), vercel, SITE)).toBe(SITE);
    expect(requestOrigin(host(), vercel, SITE)).toBe(SITE);
    expect(requestOrigin(host("localhost:3000"), {}, "http://localhost:3000")).toBe("http://localhost:3000");
  });
});

describe("buildSep10Challenge + verifySep10Challenge", () => {
  it("round-trips by the account's master key, carrying the binding hash", () => {
    const xdr = challenge();
    const tx = new Transaction(xdr, Networks.TESTNET);
    expect(tx.source).toBe(server.publicKey());
    expect(tx.sequence).toBe("0");
    expect(tx.signatures).toHaveLength(1);
    expect(Number(tx.timeBounds!.maxTime) - Number(tx.timeBounds!.minTime)).toBe(CHALLENGE_TIMEOUT_SECONDS);
    expect(tx.operations.map((op) => (op as { name?: string }).name)).toEqual(["doqtri.test auth", "web_auth_domain", BINDING_OP]);

    const result = verifySep10Challenge(sign(xdr, client), cfg);
    expect(result).toMatchObject({
      ok: true,
      account: client.publicKey(),
      challengeHash: tx.hash().toString("hex"),
      bindingHash: BINDING.toString("hex"),
    });
    if (result.ok) expect(result.expiresAt.getTime()).toBe(Number(tx.timeBounds!.maxTime) * 1000);
  });

  it("takes the master key alone, whatever co-signers or thresholds the account has", () => {
    // A co-signer or custodian signing alone gets nothing; the master key alone is enough.
    expect(verifySep10Challenge(sign(challenge(), other), cfg)).toMatchObject({ ok: false });
    expect(verifySep10Challenge(sign(challenge(), client), cfg)).toMatchObject({ ok: true });
  });

  it("refuses a challenge with signatures besides the master key's", () => {
    expect(verifySep10Challenge(sign(challenge(), client, other), cfg)).toMatchObject({ ok: false });
  });

  it("refuses a challenge from another network", () => {
    const pubnet = config(SITE, Networks.PUBLIC);
    const tx = new Transaction(challenge(pubnet), Networks.PUBLIC);
    tx.sign(client);
    expect(verifySep10Challenge(tx.toXDR(), cfg)).toMatchObject({ ok: false });
  });

  it("refuses another home domain", () => {
    const result = verifySep10Challenge(sign(challenge(config("https://evil.test")), client), cfg);
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(result.error).toMatch(/home domain/i);
  });

  it("refuses another web_auth_domain", () => {
    const xdr = WebAuth.buildChallengeTx(server, client.publicKey(), "doqtri.test", 900, Networks.TESTNET, "evil.test");
    const result = verifySep10Challenge(sign(xdr, client), cfg);
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(result.error).toMatch(/web_auth_domain/);
  });

  it("refuses an expired challenge, even inside the SDK's grace period", () => {
    const later = Date.now() + (CHALLENGE_TIMEOUT_SECONDS + 60) * 1000;
    expect(verifySep10Challenge(sign(challenge(), client), cfg, later)).toEqual({ ok: false, error: "The challenge has expired." });
  });

  it("refuses a challenge the client did not sign", () => {
    expect(verifySep10Challenge(challenge(), cfg)).toMatchObject({ ok: false });
  });

  it("refuses a challenge without the server's signature, or with a forged one", () => {
    const stripped = new Transaction(challenge(), Networks.TESTNET);
    stripped.signatures.splice(0);
    for (const xdr of [sign(stripped.toXDR(), client), sign(stripped.toXDR(), other, client)]) {
      const result = verifySep10Challenge(xdr, cfg);
      expect(result).toMatchObject({ ok: false });
      if (!result.ok) expect(result.error).toMatch(/not signed by server/i);
    }
  });

  it("reads no binding from a plain SEP-10 challenge", () => {
    const xdr = WebAuth.buildChallengeTx(server, client.publicKey(), "doqtri.test", 900, Networks.TESTNET, "doqtri.test");
    expect(verifySep10Challenge(sign(xdr, client), cfg)).toMatchObject({ ok: true, bindingHash: null });
  });
});

describe("web-auth token and binding", () => {
  const SECRET = "service-role-secret";
  const iss = cfg.issuer;

  it("round-trips sub, iss, iat, exp, jti and bnd", () => {
    const now = Date.now();
    const { token, claims } = signWebAuthToken({ iss, sub: client.publicKey(), bnd: "ab" }, SECRET, now);
    expect(claims.exp - claims.iat).toBe(WEB_AUTH_TOKEN_TTL_SECONDS);
    expect(claims.bnd).toBe("ab");
    expect(verifyWebAuthToken(token, { iss }, SECRET, now)).toEqual({ ok: true, claims });
  });

  it("refuses a tampered, expired, foreign or wrong-issuer token", () => {
    const now = Date.now();
    const { token } = signWebAuthToken({ iss, sub: client.publicKey() }, SECRET, now);
    const [h, , s] = token.split(".");
    const body = Buffer.from(JSON.stringify({ iss, sub: other.publicKey(), iat: 0, exp: 9e9, jti: "x" })).toString("base64url");
    expect(verifyWebAuthToken(`${h}.${body}.${s}`, { iss }, SECRET, now)).toEqual({ ok: false, reason: "tampered" });
    expect(verifyWebAuthToken(token, { iss }, "another-secret", now)).toEqual({ ok: false, reason: "tampered" });
    expect(verifyWebAuthToken(token, { iss: "https://evil.test/api/auth/sep10" }, SECRET, now)).toEqual({
      ok: false,
      reason: "wrong-issuer",
    });
    expect(verifyWebAuthToken(token, { iss }, SECRET, now + WEB_AUTH_TOKEN_TTL_SECONDS * 1000)).toEqual({
      ok: false,
      reason: "expired",
    });
    expect(verifyWebAuthToken("not.a-token", { iss }, SECRET, now)).toEqual({ ok: false, reason: "malformed" });
  });

  it("sets an httpOnly, Secure, SameSite=Strict binding cookie and reads it back", () => {
    const { value, hash, cookie } = newBinding();
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Secure/);
    expect(cookie).toMatch(/SameSite=Strict/);
    expect(hash.equals(bindingHash(value))).toBe(true);
    const headers = new Headers({ cookie: `a=1; ${cookie.split(";")[0]}; b=2` });
    expect(readBindingCookie(headers)).toBe(value);
    expect(readBindingCookie(new Headers())).toBeNull();
  });
});
