import { afterEach, describe, expect, it, vi } from "vitest";
import { Keypair, Networks, Transaction, WebAuth } from "@stellar/stellar-sdk";
import {
  CHALLENGE_TIMEOUT_SECONDS,
  buildSep10Challenge,
  sep10Config,
  verifySep10Challenge,
  type AccountSigners,
  type Sep10Config,
} from "./sep10";
import { signWebAuthToken, verifyWebAuthToken, WEB_AUTH_TOKEN_TTL_SECONDS } from "@/lib/web-auth";

/*
 * SEP-10 (WP-4.8, DOQ-65): challenges built and verified with generated
 * keypairs, and every way a signed challenge must be refused. Horizon is a
 * stub: `loadSigners` answers what the network would.
 */

const SITE = "https://doqtri.test";
const server = Keypair.random();
const client = Keypair.random();
const other = Keypair.random();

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

function sign(xdr: string, ...keys: Keypair[]): string {
  const tx = new Transaction(xdr, Networks.TESTNET);
  for (const key of keys) tx.sign(key);
  return tx.toXDR();
}

const unfunded = async (): Promise<AccountSigners> => null;
const funded =
  (signers: AccountSigners) =>
  async (): Promise<AccountSigners> =>
    signers;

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

describe("buildSep10Challenge + verifySep10Challenge", () => {
  it("round-trips for an account not on the network yet, by its master key", async () => {
    const now = Date.now();
    const xdr = buildSep10Challenge(cfg, client.publicKey());
    const tx = new Transaction(xdr, Networks.TESTNET);
    expect(tx.source).toBe(server.publicKey());
    expect(Number(tx.timeBounds!.maxTime) - Number(tx.timeBounds!.minTime)).toBe(CHALLENGE_TIMEOUT_SECONDS);

    const result = await verifySep10Challenge(sign(xdr, client), cfg, unfunded, now);
    expect(result).toMatchObject({ ok: true, account: client.publicKey(), challengeHash: tx.hash().toString("hex") });
    if (result.ok) expect(result.expiresAt.getTime()).toBe(Number(tx.timeBounds!.maxTime) * 1000);
  });

  it("for an existing account, meets its medium threshold (0 counts as 1)", async () => {
    const xdr = sign(buildSep10Challenge(cfg, client.publicKey()), client);
    const single = funded({ threshold: 0, signers: [{ key: client.publicKey(), weight: 1, type: "ed25519_public_key" }] });
    expect(await verifySep10Challenge(xdr, cfg, single)).toMatchObject({ ok: true });
  });

  it("for a multisig account, needs enough weight", async () => {
    const multisig = funded({
      threshold: 2,
      signers: [
        { key: client.publicKey(), weight: 1, type: "ed25519_public_key" },
        { key: other.publicKey(), weight: 1, type: "ed25519_public_key" },
      ],
    });
    const xdr = buildSep10Challenge(cfg, client.publicKey());
    expect(await verifySep10Challenge(sign(xdr, client), cfg, multisig)).toMatchObject({ ok: false, reason: "invalid" });
    expect(await verifySep10Challenge(sign(xdr, client, other), cfg, multisig)).toMatchObject({
      ok: true,
      account: client.publicKey(),
    });
  });

  it("does not count a weight-0 (disabled) master key", async () => {
    const disabled = funded({
      threshold: 0,
      signers: [
        { key: client.publicKey(), weight: 0, type: "ed25519_public_key" },
        { key: other.publicKey(), weight: 1, type: "ed25519_public_key" },
      ],
    });
    const xdr = buildSep10Challenge(cfg, client.publicKey());
    expect(await verifySep10Challenge(sign(xdr, client), cfg, disabled)).toMatchObject({ ok: false });
    expect(await verifySep10Challenge(sign(xdr, other), cfg, disabled)).toMatchObject({ ok: true });
  });

  it("refuses a challenge from another network", async () => {
    const pubnet = config(SITE, Networks.PUBLIC);
    const tx = new Transaction(buildSep10Challenge(pubnet, client.publicKey()), Networks.PUBLIC);
    tx.sign(client);
    expect(await verifySep10Challenge(tx.toXDR(), cfg, unfunded)).toMatchObject({ ok: false, reason: "invalid" });
  });

  it("refuses another home domain", async () => {
    const xdr = sign(buildSep10Challenge(config("https://evil.test"), client.publicKey()), client);
    const result = await verifySep10Challenge(xdr, cfg, unfunded);
    expect(result).toMatchObject({ ok: false, reason: "invalid" });
    if (!result.ok) expect(result.error).toMatch(/home domain/i);
  });

  it("refuses another web_auth_domain", async () => {
    const xdr = WebAuth.buildChallengeTx(server, client.publicKey(), "doqtri.test", 900, Networks.TESTNET, "evil.test");
    const result = await verifySep10Challenge(sign(xdr, client), cfg, unfunded);
    expect(result).toMatchObject({ ok: false, reason: "invalid" });
    if (!result.ok) expect(result.error).toMatch(/web_auth_domain/);
  });

  it("refuses an expired challenge, even inside the SDK's grace period", async () => {
    const xdr = sign(buildSep10Challenge(cfg, client.publicKey()), client);
    const later = Date.now() + (CHALLENGE_TIMEOUT_SECONDS + 60) * 1000;
    expect(await verifySep10Challenge(xdr, cfg, unfunded, later)).toEqual({
      ok: false,
      reason: "invalid",
      error: "The challenge has expired.",
    });
  });

  it("refuses a challenge the client did not sign", async () => {
    const xdr = buildSep10Challenge(cfg, client.publicKey());
    expect(await verifySep10Challenge(xdr, cfg, unfunded)).toMatchObject({ ok: false, reason: "invalid" });
  });

  it("refuses a challenge signed by another key", async () => {
    const xdr = sign(buildSep10Challenge(cfg, client.publicKey()), other);
    expect(await verifySep10Challenge(xdr, cfg, unfunded)).toMatchObject({ ok: false, reason: "invalid" });
  });

  it("refuses a challenge without the server's signature, or with a forged one", async () => {
    const stripped = new Transaction(buildSep10Challenge(cfg, client.publicKey()), Networks.TESTNET);
    stripped.signatures.splice(0);
    const missing = sign(stripped.toXDR(), client);
    const forged = sign(stripped.toXDR(), other, client);
    for (const xdr of [missing, forged]) {
      const result = await verifySep10Challenge(xdr, cfg, unfunded);
      expect(result).toMatchObject({ ok: false, reason: "invalid" });
      if (!result.ok) expect(result.error).toMatch(/not signed by server/i);
    }
  });

  it("answers unavailable when the network cannot be read", async () => {
    const xdr = sign(buildSep10Challenge(cfg, client.publicKey()), client);
    const down = async (): Promise<AccountSigners> => {
      throw new Error("horizon down");
    };
    expect(await verifySep10Challenge(xdr, cfg, down)).toMatchObject({ ok: false, reason: "unavailable" });
  });
});

describe("web-auth token", () => {
  const SECRET = "service-role-secret";
  const iss = cfg.issuer;

  it("round-trips sub, iss, iat, exp and jti", () => {
    const now = Date.now();
    const { token, claims } = signWebAuthToken({ iss, sub: client.publicKey() }, SECRET, now);
    expect(claims.exp - claims.iat).toBe(WEB_AUTH_TOKEN_TTL_SECONDS);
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
});
