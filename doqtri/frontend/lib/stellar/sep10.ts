import "server-only";
import { Horizon, Keypair, NotFoundError, StrKey, WebAuth } from "@stellar/stellar-sdk";
import { clean, HORIZON_URL, NETWORK_PASSPHRASE } from "@/lib/stellar/config";
import { SEP10_PATH } from "@/lib/stellar/stellar-toml";
import { SITE_URL } from "@/lib/site-url";

/**
 * SEP-10 v3.4 web authentication for classic G… accounts (WP-4.8, DOQ-65;
 * server-only). GET /api/auth/sep10 builds a challenge signed with the
 * server's signing key; POST verifies the wallet's signed copy and answers a
 * JWT (lib/web-auth.ts), which POST /api/auth/wallet/session trades for the
 * same Supabase session the SEP-53 route opens.
 *
 * Served only when STELLAR_WEB_AUTH_SEP10=1 and the signing secret's public
 * key equals STELLAR_WEB_AUTH_SIGNING_KEY, the key stellar.toml publishes:
 * a challenge signed by any other key would fail every wallet's check.
 */

/** SEP-10 recommends 15 minutes. */
export const CHALLENGE_TIMEOUT_SECONDS = 15 * 60;

export type Sep10Config = {
  keypair: Keypair;
  /** The site's host: the challenge's `<home_domain> auth` key. */
  homeDomain: string;
  /** The host of WEB_AUTH_ENDPOINT, as stellar.toml advertises it. */
  webAuthDomain: string;
  networkPassphrase: string;
  /** The JWT's `iss`: the endpoint's URL. */
  issuer: string;
};

export type Sep10ConfigResult =
  | { ok: true; config: Sep10Config }
  | { ok: false; reason: "off" }
  | { ok: false; reason: "misconfigured"; problem: string };

let reported: string | null = null;

/**
 * Reads and checks the env. A misconfiguration is logged once per instance,
 * naming the variable at fault and never printing a key.
 */
export function sep10Config(
  env: Record<string, string | undefined> = process.env,
  siteUrl: string = SITE_URL,
  networkPassphrase: string = NETWORK_PASSPHRASE,
): Sep10ConfigResult {
  if (!["1", "true"].includes(clean(env.STELLAR_WEB_AUTH_SEP10).toLowerCase())) return { ok: false, reason: "off" };

  const publicKey = clean(env.STELLAR_WEB_AUTH_SIGNING_KEY);
  const secret = clean(env.STELLAR_WEB_AUTH_SIGNING_SECRET);
  let problem: string | null = null;
  let keypair: Keypair | null = null;
  let host = "";
  try {
    host = new URL(siteUrl).host;
  } catch {
    problem = "the site URL is not a valid URL";
  }
  if (!problem && !StrKey.isValidEd25519PublicKey(publicKey)) problem = "STELLAR_WEB_AUTH_SIGNING_KEY is missing or not a G… key";
  else if (!problem && !StrKey.isValidEd25519SecretSeed(secret)) problem = "STELLAR_WEB_AUTH_SIGNING_SECRET is missing or not an S… secret";
  else if (!problem) {
    keypair = Keypair.fromSecret(secret);
    if (keypair.publicKey() !== publicKey) {
      problem = "STELLAR_WEB_AUTH_SIGNING_SECRET does not belong to STELLAR_WEB_AUTH_SIGNING_KEY";
    }
  }
  if (problem || !keypair) {
    const text = problem ?? "unknown";
    if (reported !== text) console.error(`[auth/sep10] SEP-10 is on but not served: ${text}.`);
    reported = text;
    return { ok: false, reason: "misconfigured", problem: text };
  }
  return {
    ok: true,
    config: {
      keypair,
      homeDomain: host,
      webAuthDomain: host,
      networkPassphrase,
      issuer: `${siteUrl.replace(/\/$/, "")}${SEP10_PATH}`,
    },
  };
}

/** The JWT issuer the session exchange accepts: the same value as Sep10Config.issuer. */
export const SEP10_ISSUER = `${SITE_URL}${SEP10_PATH}`;

export function buildSep10Challenge(config: Sep10Config, account: string): string {
  return WebAuth.buildChallengeTx(
    config.keypair,
    account,
    config.homeDomain,
    CHALLENGE_TIMEOUT_SECONDS,
    config.networkPassphrase,
    config.webAuthDomain,
  );
}

/** An account's signers and the threshold a sign-in must meet; null when the account does not exist. */
export type AccountSigners = { threshold: number; signers: Horizon.ServerApi.AccountRecordSigners[] } | null;

/**
 * SEP-10 for an existing account: the signatures must reach a threshold the
 * server picks. Sign-in uses the account's medium threshold, as SEP-10
 * suggests; a threshold of 0 counts as 1, and weight-0 signers are dropped,
 * because on Stellar a weight-0 key cannot sign for the account at all.
 */
export async function loadAccountSigners(account: string): Promise<AccountSigners> {
  try {
    const record = await new Horizon.Server(HORIZON_URL).loadAccount(account);
    return {
      threshold: record.thresholds.med_threshold,
      signers: record.signers,
    };
  } catch (error) {
    if (error instanceof NotFoundError) return null;
    throw error;
  }
}

export type Sep10Verified =
  | { ok: true; account: string; challengeHash: string; expiresAt: Date }
  | { ok: false; reason: "invalid"; error: string }
  | { ok: false; reason: "unavailable"; error: string };

/**
 * Checks a signed challenge: the SDK's readChallengeTx covers the envelope,
 * the network (the hash every signature signs includes the passphrase), the
 * server's signature, sequence 0, the home domain and web_auth_domain; then
 * the client's signatures, against the master key for an account that does
 * not exist yet or against the account's signers and threshold (Horizon) for
 * one that does. Replay is the caller's job: `challengeHash` (the
 * transaction hash, which signatures do not change) is used once.
 */
export async function verifySep10Challenge(
  transaction: string,
  config: Sep10Config,
  loadSigners: (account: string) => Promise<AccountSigners> = loadAccountSigners,
  now = Date.now(),
): Promise<Sep10Verified> {
  const server = config.keypair.publicKey();
  const { networkPassphrase, homeDomain, webAuthDomain } = config;
  let read: ReturnType<typeof WebAuth.readChallengeTx>;
  try {
    read = WebAuth.readChallengeTx(transaction, server, networkPassphrase, homeDomain, webAuthDomain);
  } catch (error) {
    return { ok: false, reason: "invalid", error: (error as Error).message };
  }
  const account = read.clientAccountID;
  if (!StrKey.isValidEd25519PublicKey(account)) {
    return { ok: false, reason: "invalid", error: "Only G… accounts sign in through SEP-10 here." };
  }
  // The SDK allows five minutes past maxTime for clock skew; the challenge's
  // own expiry is the one this server promised, so it is enforced exactly.
  const maxTime = Number(read.tx.timeBounds?.maxTime ?? 0);
  if (!(Math.floor(now / 1000) <= maxTime)) return { ok: false, reason: "invalid", error: "The challenge has expired." };

  let signers: AccountSigners;
  try {
    signers = await loadSigners(account);
  } catch {
    return { ok: false, reason: "unavailable", error: "Could not read the account from the network. Try again." };
  }
  try {
    if (signers === null) {
      WebAuth.verifyChallengeTxSigners(transaction, server, networkPassphrase, [account], homeDomain, webAuthDomain);
    } else {
      WebAuth.verifyChallengeTxThreshold(
        transaction,
        server,
        networkPassphrase,
        Math.max(1, signers.threshold),
        signers.signers.filter((s) => s.weight > 0),
        homeDomain,
        webAuthDomain,
      );
    }
  } catch (error) {
    return { ok: false, reason: "invalid", error: (error as Error).message };
  }
  return { ok: true, account, challengeHash: read.tx.hash().toString("hex"), expiresAt: new Date(maxTime * 1000) };
}
