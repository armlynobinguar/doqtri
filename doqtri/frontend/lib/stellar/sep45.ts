import "server-only";
import { randomBytes } from "node:crypto";
import { Address, authorizeEntry, Contract, rpc, StrKey, xdr } from "@stellar/stellar-sdk";
import { clean, MAINNET_PASSPHRASE, NETWORK_PASSPHRASE, RPC_URL } from "@/lib/stellar/config";
import { CHALLENGE_TIMEOUT_SECONDS, webAuthFlag, webAuthSigner, type Sep10Config } from "@/lib/stellar/sep10";
import {
  decodeEntries,
  encodeEntries,
  readChallengeEntries,
  WEB_AUTH_FUNCTION,
  webAuthArgs,
  webAuthVerifyTx,
  type Sep45Refusal,
} from "@/lib/stellar/sep45-entries";
import { SEP45_PATH } from "@/lib/stellar/stellar-toml";
import { SITE_URL } from "@/lib/site-url";

/**
 * SEP-45 v0.1.1 web authentication for contract accounts, the passkey smart
 * wallets (WP-4.8, DOQ-66; server-only). GET /api/auth/sep45 answers two
 * authorization entries for `web_auth_verify` on the web-auth contract, the
 * server's signed; POST checks the pair the wallet sends back, simulates the
 * call with them and answers a JWT (lib/web-auth.ts), which
 * POST /api/auth/wallet/session trades for the wallet owner's session.
 *
 * Served only when STELLAR_WEB_AUTH_SEP45=1, the SEP-10 signing key pair is
 * set up and STELLAR_WEB_AUTH_CONTRACT_ID names a contract (on mainnet, also
 * only with SOROBAN_RPC_URL set). The signing key's account must exist on
 * the network: the simulation checks the server's signature against it.
 *
 * Doqtri deploys no web-auth contract. The one in use must run the SEP's
 * reference wasm (WEB_AUTH_WASM_HASH), which any server may share.
 */

/**
 * sha256 of the reference web-auth wasm: stellar/sep45-reference at 3dcabc9,
 * the build SEP-45 lists for pubnet. It has `web_auth_verify` and nothing
 * else: no admin, no upgrade, no storage, so an instance can never change.
 * A contract running any other code is refused, because the sign-in is only
 * as good as that function's require_auth calls.
 */
export const WEB_AUTH_WASM_HASH = "3c8d0b8b347752e57abe0b50380401ca8f5793bc971b685fd072571bbf5d54cc";

/**
 * How long the server's signature lasts, in ledgers: the challenge's 15
 * minutes at 5 seconds a ledger, plus slack. The app's own passkey signature
 * takes the same expiry.
 */
export const CHALLENGE_LEDGERS = Math.ceil(CHALLENGE_TIMEOUT_SECONDS / 5) + 20;

/** Far more than two entries with a WebAuthn signature need. */
const MAX_ENTRIES_LENGTH = 32_768;

export type Sep45Config = Sep10Config & { contractId: string };

export type Sep45ConfigResult =
  | { ok: true; config: Sep45Config }
  | { ok: false; reason: "off" }
  | { ok: false; reason: "misconfigured"; problem: string };

let reported: string | null = null;

/** The JWT issuer for an origin: its SEP-45 endpoint. */
export const sep45Issuer = (origin: string) => `${origin.replace(/\/$/, "")}${SEP45_PATH}`;

/** Reads and checks the env, as sep10Config does; a problem is logged once per instance. */
export function sep45Config(
  env: Record<string, string | undefined> = process.env,
  siteUrl: string = SITE_URL,
  networkPassphrase: string = NETWORK_PASSPHRASE,
): Sep45ConfigResult {
  if (!webAuthFlag(env.STELLAR_WEB_AUTH_SEP45)) return { ok: false, reason: "off" };

  const signer = webAuthSigner(env, siteUrl);
  const contractId = clean(env.STELLAR_WEB_AUTH_CONTRACT_ID);
  const problem =
    "problem" in signer
      ? signer.problem
      : !StrKey.isValidContract(contractId)
        ? "STELLAR_WEB_AUTH_CONTRACT_ID is missing or not a C… contract"
        : // The simulation decides the sign-in, so on mainnet it runs on this deployment's own RPC, never the public default.
          networkPassphrase === MAINNET_PASSPHRASE && !clean(env.SOROBAN_RPC_URL)
          ? "SOROBAN_RPC_URL is not set: on mainnet SEP-45 needs this deployment's own RPC"
          : null;
  if (problem || "problem" in signer) {
    const text = problem ?? "unknown";
    if (reported !== text) console.error(`[auth/sep45] SEP-45 is on but not served: ${text}.`);
    reported = text;
    return { ok: false, reason: "misconfigured", problem: text };
  }
  return {
    ok: true,
    config: {
      keypair: signer.keypair,
      homeDomain: signer.host,
      webAuthDomain: signer.host,
      networkPassphrase,
      issuer: sep45Issuer(siteUrl),
      contractId,
    },
  };
}

/** Contracts already seen running the reference wasm. It cannot be replaced, so one look per instance is enough. */
const referenceContracts = new Set<string>();

/**
 * Whether the configured contract runs the reference wasm; throws when the
 * RPC cannot say. An archived instance still answers, and simulation
 * restores it in memory, so the contract does not have to be live.
 */
async function runsReferenceWasm(config: Sep45Config, server: rpc.Server): Promise<boolean> {
  if (referenceContracts.has(config.contractId)) return true;
  const { entries } = await server.getLedgerEntries(new Contract(config.contractId).getFootprint());
  const executable = entries[0]?.val.contractData().val().instance().executable();
  const wasm = executable?.switch().name === "contractExecutableWasm" ? executable.wasmHash().toString("hex") : null;
  if (wasm !== WEB_AUTH_WASM_HASH) {
    console.error("[auth/sep45] STELLAR_WEB_AUTH_CONTRACT_ID does not run the SEP-45 reference wasm; refusing to use it.");
    return false;
  }
  referenceContracts.add(config.contractId);
  return true;
}

/** The latest ledger for a new challenge, or null when the contract is not the reference one or the RPC cannot be read. */
export async function sep45LatestLedger(config: Sep45Config, server: rpc.Server = new rpc.Server(RPC_URL)): Promise<number | null> {
  try {
    return (await runsReferenceWasm(config, server)) ? (await server.getLatestLedger()).sequence : null;
  } catch {
    // The SDK's errors can carry the RPC URL and its key (lib/stellar/config.ts): nothing of them is logged.
    console.error("[auth/sep45] the Soroban RPC could not be read.");
    return null;
  }
}

const NONCE = /^[0-9a-f]{32}\.(\d{1,12})\.([0-9a-f]{64})$/;

/**
 * The two entries for `account`, the server's signed. The nonce carries the
 * challenge's expiry and the hash of the browser's binding cookie
 * (lib/web-auth.ts) beside 16 random bytes; the server's signature covers
 * the arguments, so on the way back they are this server's own.
 */
export async function buildSep45Challenge(
  config: Sep45Config,
  account: string,
  bindingHash: Buffer,
  latestLedger: number,
  now = Date.now(),
): Promise<string> {
  const server = config.keypair.publicKey();
  const expires = Math.floor(now / 1000) + CHALLENGE_TIMEOUT_SECONDS;
  const args = webAuthArgs({
    account,
    home_domain: config.homeDomain,
    nonce: `${randomBytes(16).toString("hex")}.${expires}.${bindingHash.toString("hex")}`,
    web_auth_domain: config.webAuthDomain,
    web_auth_domain_account: server,
  });
  const validUntil = latestLedger + CHALLENGE_LEDGERS;
  const entry = (address: string, signatureExpirationLedger: number) =>
    new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
        new xdr.SorobanAddressCredentials({
          address: Address.fromString(address).toScAddress(),
          // A positive int64; the ledger never sees it, the call is only simulated.
          nonce: xdr.Int64.fromString((BigInt(`0x${randomBytes(8).toString("hex")}`) >> BigInt(1)).toString()),
          signatureExpirationLedger,
          signature: xdr.ScVal.scvVoid(),
        }),
      ),
      rootInvocation: new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
          new xdr.InvokeContractArgs({
            contractAddress: Address.fromString(config.contractId).toScAddress(),
            functionName: WEB_AUTH_FUNCTION,
            args: [args],
          }),
        ),
        subInvocations: [],
      }),
    });
  const serverEntry = await authorizeEntry(entry(server, 0), config.keypair, validUntil, config.networkPassphrase);
  // The wallet's entry suggests the same expiry; the wallet sets its own when it signs.
  return encodeEntries([entry(account, validUntil), serverEntry]);
}

export type Sep45Challenge =
  | {
      ok: true;
      account: string;
      nonce: string;
      expiresAt: Date;
      bindingHash: string;
      args: xdr.ScVal;
      entries: xdr.SorobanAuthorizationEntry[];
    }
  | { ok: false; reason: Sep45Refusal | "nonce" | "expired" };

/**
 * Everything SEP-45 has the server check before it simulates: the entries
 * against this server's config and the server's own signature
 * (readChallengeEntries), then the nonce's expiry. Nothing here says the
 * wallet signed: simulateSep45 does. Replay is the caller's job: `nonce` is
 * used once.
 */
export function readSep45Challenge(entriesXdr: string, config: Sep45Config, now = Date.now()): Sep45Challenge {
  if (entriesXdr.length > MAX_ENTRIES_LENGTH) return { ok: false, reason: "malformed" };
  const read = readChallengeEntries(decodeEntries(entriesXdr), {
    contractId: config.contractId,
    homeDomain: config.homeDomain,
    webAuthDomain: config.webAuthDomain,
    serverAccount: config.keypair.publicKey(),
    networkPassphrase: config.networkPassphrase,
  });
  if (!read.ok) return read;

  // Server-signed, so this is the nonce GET wrote.
  const nonce = NONCE.exec(read.nonce);
  if (!nonce) return { ok: false, reason: "nonce" };
  const expires = Number(nonce[1]);
  if (!(Math.floor(now / 1000) <= expires)) return { ok: false, reason: "expired" };

  return {
    ok: true,
    account: read.account,
    nonce: read.nonce,
    expiresAt: new Date(expires * 1000),
    bindingHash: nonce[2],
    args: read.args,
    entries: [read.serverEntry, read.clientEntry],
  };
}

/**
 * SEP-45's last step: simulate `web_auth_verify(args)` with the returned
 * entries. The contract requires the account's and the server's
 * authorization, so the simulation succeeds only if the wallet's own
 * __check_auth accepts the signature in its entry, against its signers as
 * they are on the ledger now, and neither signature has expired.
 *
 * "enforce" is essential: left to its default, the RPC records the
 * authorization a call needs instead of checking it whenever a transaction
 * carries no entries, and such a simulation succeeds for anyone.
 */
export async function simulateSep45(
  config: Sep45Config,
  challenge: Extract<Sep45Challenge, { ok: true }>,
  server: rpc.Server = new rpc.Server(RPC_URL),
): Promise<"authorized" | "refused" | "unavailable"> {
  const tx = webAuthVerifyTx(config, challenge.args, challenge.entries);
  try {
    if (!(await runsReferenceWasm(config, server))) return "unavailable";
    const simulation = await server.simulateTransaction(tx, undefined, "enforce");
    if (rpc.Api.isSimulationError(simulation)) return "refused";
    // The SDK calls any answer without an error a success, an empty one included: only a call that returned counts.
    if (rpc.Api.isSimulationSuccess(simulation) && simulation.result?.retval) return "authorized";
    console.error("[auth/sep45] the Soroban RPC answered a simulation with neither a result nor an error.");
    return "unavailable";
  } catch {
    console.error("[auth/sep45] the Soroban RPC could not simulate.");
    return "unavailable";
  }
}
