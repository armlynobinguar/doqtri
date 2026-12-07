import "server-only";
import { Keypair, Operation, StrKey, Transaction, TransactionBuilder, WebAuth } from "@stellar/stellar-sdk";
import { clean, NETWORK_PASSPHRASE } from "@/lib/stellar/config";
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
  if (!webAuthFlag(env.STELLAR_WEB_AUTH_SEP10)) return { ok: false, reason: "off" };

  const signer = webAuthSigner(env, siteUrl);
  if ("problem" in signer) {
    if (reported !== signer.problem) console.error(`[auth/sep10] SEP-10 is on but not served: ${signer.problem}.`);
    reported = signer.problem;
    return { ok: false, reason: "misconfigured", problem: signer.problem };
  }
  return {
    ok: true,
    config: {
      keypair: signer.keypair,
      homeDomain: signer.host,
      webAuthDomain: signer.host,
      networkPassphrase,
      issuer: sep10Issuer(siteUrl),
    },
  };
}

/** A web-auth switch (STELLAR_WEB_AUTH_SEP10, STELLAR_WEB_AUTH_SEP45): on for "1" or "true". */
export const webAuthFlag = (raw: string | undefined) => ["1", "true"].includes(clean(raw).toLowerCase());

/**
 * The key pair SEP-10 and SEP-45 (lib/stellar/sep45.ts) both sign with, and
 * the site's host; or the problem, naming the variable at fault and never a key.
 */
export function webAuthSigner(
  env: Record<string, string | undefined>,
  siteUrl: string,
): { keypair: Keypair; host: string } | { problem: string } {
  let host: string;
  try {
    host = new URL(siteUrl).host;
  } catch {
    return { problem: "the site URL is not a valid URL" };
  }
  const publicKey = clean(env.STELLAR_WEB_AUTH_SIGNING_KEY);
  const secret = clean(env.STELLAR_WEB_AUTH_SIGNING_SECRET);
  if (!StrKey.isValidEd25519PublicKey(publicKey)) return { problem: "STELLAR_WEB_AUTH_SIGNING_KEY is missing or not a G… key" };
  if (!StrKey.isValidEd25519SecretSeed(secret)) return { problem: "STELLAR_WEB_AUTH_SIGNING_SECRET is missing or not an S… secret" };
  const keypair = Keypair.fromSecret(secret);
  if (keypair.publicKey() !== publicKey) {
    return { problem: "STELLAR_WEB_AUTH_SIGNING_SECRET does not belong to STELLAR_WEB_AUTH_SIGNING_KEY" };
  }
  return { keypair, host };
}

/**
 * The origin that serves this request, when it is one of this deployment's
 * own hosts: SITE_URL's, or a Vercel deployment / branch / production host.
 * A preview then issues challenges and tokens for its own host, and a token
 * from one deployment is refused by another (its `iss` differs). Any other
 * Host header (spoofed, or a host Vercel does not report) falls back to SITE_URL.
 */
export function requestOrigin(
  headers: Headers,
  env: Record<string, string | undefined> = process.env,
  siteUrl: string = SITE_URL,
): string {
  const host = headers.get("host")?.trim().toLowerCase();
  if (!host) return siteUrl;
  try {
    if (host === new URL(siteUrl).host) return siteUrl;
  } catch {
    return siteUrl;
  }
  const vercel = [env.VERCEL_URL, env.VERCEL_BRANCH_URL, env.VERCEL_PROJECT_PRODUCTION_URL].map((h) => clean(h).toLowerCase());
  return vercel.includes(host) ? `https://${host}` : siteUrl;
}

/** The JWT issuer for an origin: its SEP-10 endpoint, as Sep10Config.issuer. */
export const sep10Issuer = (origin: string) => `${origin.replace(/\/$/, "")}${SEP10_PATH}`;

/** The ManageData entry that carries the app's binding hash (lib/web-auth.ts). */
export const BINDING_OP = "client_binding";

/**
 * SEP-10's challenge plus one server-sourced ManageData entry, `client_binding`,
 * holding the 32-byte hash of the browser's binding cookie. SEP-10 allows
 * further operations whose source is the server's account; wallets show it
 * and sign it with the rest. The SDK has no option for it, so the challenge
 * is cloned with the entry added and signed again.
 */
export function buildSep10Challenge(config: Sep10Config, account: string, bindingHash: Buffer): string {
  const base = WebAuth.buildChallengeTx(
    config.keypair,
    account,
    config.homeDomain,
    CHALLENGE_TIMEOUT_SECONDS,
    config.networkPassphrase,
    config.webAuthDomain,
  );
  const tx = TransactionBuilder.cloneFrom(new Transaction(base, config.networkPassphrase))
    .addOperation(Operation.manageData({ name: BINDING_OP, value: bindingHash, source: config.keypair.publicKey() }))
    .build();
  tx.sign(config.keypair);
  return tx.toXDR();
}

export type Sep10Verified =
  | { ok: true; account: string; challengeHash: string; expiresAt: Date; bindingHash: string | null }
  | { ok: false; error: string };

/**
 * Checks a signed challenge: the SDK's readChallengeTx covers the envelope,
 * the network (the hash every signature signs includes the passphrase), the
 * server's signature, sequence 0, the home domain and web_auth_domain; then
 * the client's signature.
 *
 * Master key only, funded account or not. This departs from SEP-10's advice
 * to weigh an existing account's signers against a threshold, on purpose:
 * the sign-in proves ownership of the address for a doqtri session, as the
 * SEP-53 path always has, so a co-signer or custodian must not get the
 * user's session, and an account whose master weight is under its threshold
 * must not be locked out. No Horizon read is needed.
 *
 * Replay is the caller's job: `challengeHash` (the transaction hash, which
 * signatures do not change) is used once.
 */
export function verifySep10Challenge(transaction: string, config: Sep10Config, now = Date.now()): Sep10Verified {
  const server = config.keypair.publicKey();
  const { networkPassphrase, homeDomain, webAuthDomain } = config;
  let read: ReturnType<typeof WebAuth.readChallengeTx>;
  try {
    read = WebAuth.readChallengeTx(transaction, server, networkPassphrase, homeDomain, webAuthDomain);
  } catch (error) {
    return { ok: false, error: (error as Error).message };
  }
  const account = read.clientAccountID;
  if (!StrKey.isValidEd25519PublicKey(account)) return { ok: false, error: "Only G… accounts sign in through SEP-10 here." };
  // The SDK allows five minutes past maxTime for clock skew; the challenge's
  // own expiry is the one this server promised, so it is enforced exactly.
  const maxTime = Number(read.tx.timeBounds?.maxTime ?? 0);
  if (!(Math.floor(now / 1000) <= maxTime)) return { ok: false, error: "The challenge has expired." };

  try {
    WebAuth.verifyChallengeTxSigners(transaction, server, networkPassphrase, [account], homeDomain, webAuthDomain);
  } catch (error) {
    return { ok: false, error: (error as Error).message };
  }
  // Server-signed, so this entry is the one GET put there.
  const binding = read.tx.operations.find(
    (op) => op.type === "manageData" && op.name === BINDING_OP && op.source === server,
  ) as { value?: Buffer } | undefined;
  return {
    ok: true,
    account,
    challengeHash: read.tx.hash().toString("hex"),
    expiresAt: new Date(maxTime * 1000),
    bindingHash: binding?.value ? binding.value.toString("hex") : null,
  };
}
