import { Account, Address, BASE_FEE, Contract, hash, Keypair, scValToNative, StrKey, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { Buffer } from "buffer";

/**
 * SEP-45 v0.1.1 challenges as both sides must read them (WP-4.8, DOQ-66):
 * the server on the way back (lib/stellar/sep45.ts) and the app before the
 * passkey signs (lib/passkey-sign-in.ts). Runs in the browser and on the
 * server, so nothing here reads env or the network.
 *
 * A challenge is two authorization entries for one call,
 * `web_auth_verify(args)` on the web-auth contract: the server's, signed,
 * and the contract account's, for its wallet to sign. Every value is compared
 * with what the reader already knows (`Sep45Expected`), never with another
 * value from the entries.
 */

export const WEB_AUTH_FUNCTION = "web_auth_verify";

/** The reader's own configuration. */
export type Sep45Expected = {
  /** WEB_AUTH_CONTRACT_ID. */
  contractId: string;
  homeDomain: string;
  webAuthDomain: string;
  /** SIGNING_KEY (G…). */
  serverAccount: string;
  networkPassphrase: string;
  /** The account the app asked a challenge for; the server takes it from the entries. */
  account?: string;
};

export type Sep45Refusal =
  | "malformed"
  | "entries"
  | "credentials"
  | "contract"
  | "function"
  | "sub-invocations"
  | "arguments"
  | "home-domain"
  | "web-auth-domain"
  | "server-account"
  | "account"
  | "server-signature";

export type Sep45Read =
  | {
      ok: true;
      account: string;
      nonce: string;
      /** The one argument of web_auth_verify: the Symbol → String map. */
      args: xdr.ScVal;
      serverEntry: xdr.SorobanAuthorizationEntry;
      clientEntry: xdr.SorobanAuthorizationEntry;
    }
  | { ok: false; reason: Sep45Refusal };

/** No client domain here, so exactly these keys: an extra or missing one is refused. */
const ARGS = ["account", "home_domain", "nonce", "web_auth_domain", "web_auth_domain_account"] as const;
type Args = Record<(typeof ARGS)[number], string>;

/** XDR `SorobanAuthorizationEntries`: a count, then the entries. */
export function encodeEntries(entries: xdr.SorobanAuthorizationEntry[]): string {
  const count = Buffer.alloc(4);
  count.writeUInt32BE(entries.length);
  return Buffer.concat([count, ...entries.map((entry) => entry.toXDR())]).toString("base64");
}

/** Null when `value` is not base64 XDR `SorobanAuthorizationEntries`. */
export function decodeEntries(value: string): xdr.SorobanAuthorizationEntry[] | null {
  try {
    return xdr.SorobanAuthorizationEntries.fromXDR(value, "base64");
  } catch {
    return null;
  }
}

/** The `web_auth_verify` arguments: a map sorted by key, as Soroban requires. */
export function webAuthArgs(fields: Args): xdr.ScVal {
  return xdr.ScVal.scvMap(
    [...ARGS].sort().map((key) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val: xdr.ScVal.scvString(fields[key]) })),
  );
}

function readArgs(value: xdr.ScVal): Args | null {
  if (value.switch().name !== "scvMap") return null;
  const found: Record<string, string> = {};
  for (const entry of value.map() ?? []) {
    if (entry.key().switch().name !== "scvSymbol" || entry.val().switch().name !== "scvString") return null;
    const key = entry.key().sym().toString();
    if (key in found || !(ARGS as readonly string[]).includes(key)) return null;
    found[key] = entry.val().str().toString();
  }
  return ARGS.every((key) => key in found) ? (found as Args) : null;
}

/** The credentials' address, or null for any other kind (the source account, delegates). */
function credentialAddress(entry: xdr.SorobanAuthorizationEntry): string | null {
  const credentials = entry.credentials();
  if (credentials.switch().name !== "sorobanCredentialsAddress") return null;
  return Address.fromScAddress(credentials.address().address()).toString();
}

/** What an address signs for an entry: the network, the entry's nonce and expiry, and the whole invocation. */
function signaturePayload(entry: xdr.SorobanAuthorizationEntry, networkPassphrase: string): Buffer {
  const credentials = entry.credentials().address();
  return hash(
    xdr.HashIdPreimage.envelopeTypeSorobanAuthorization(
      new xdr.HashIdPreimageSorobanAuthorization({
        networkId: hash(Buffer.from(networkPassphrase)),
        nonce: credentials.nonce(),
        signatureExpirationLedger: credentials.signatureExpirationLedger(),
        invocation: entry.rootInvocation(),
      }),
    ).toXDR(),
  );
}

/** True when the entry carries exactly one signature and it is `account`'s own, as the SDK's authorizeEntry writes it. */
function signedBy(entry: xdr.SorobanAuthorizationEntry, account: string, networkPassphrase: string): boolean {
  try {
    const signatures = scValToNative(entry.credentials().address().signature()) as { public_key: Uint8Array; signature: Uint8Array }[];
    if (!Array.isArray(signatures) || signatures.length !== 1) return false;
    const [{ public_key, signature }] = signatures;
    const keypair = Keypair.fromPublicKey(account);
    return (
      Buffer.from(public_key).equals(keypair.rawPublicKey()) &&
      keypair.verify(signaturePayload(entry, networkPassphrase), Buffer.from(signature))
    );
  } catch {
    return false;
  }
}

/**
 * The checks SEP-45 asks of both the client and the server before anything
 * is signed or simulated: two address entries, each exactly
 * `web_auth_verify(args)` on the expected contract with no sub-invocations
 * and the same arguments; the arguments name the expected domains and server
 * account; one entry is the server's and carries its signature, the other is
 * the contract account's.
 */
export function readChallengeEntries(entries: xdr.SorobanAuthorizationEntry[] | null, expected: Sep45Expected): Sep45Read {
  if (!entries) return { ok: false, reason: "malformed" };
  if (entries.length !== 2) return { ok: false, reason: "entries" };

  const addresses = entries.map(credentialAddress);
  if (addresses.some((address) => address === null)) return { ok: false, reason: "credentials" };

  let args: xdr.ScVal | null = null;
  for (const entry of entries) {
    const invocation = entry.rootInvocation();
    if (invocation.function().switch().name !== "sorobanAuthorizedFunctionTypeContractFn") return { ok: false, reason: "function" };
    const call = invocation.function().contractFn();
    if (Address.fromScAddress(call.contractAddress()).toString() !== expected.contractId) return { ok: false, reason: "contract" };
    if (call.functionName().toString() !== WEB_AUTH_FUNCTION) return { ok: false, reason: "function" };
    if (invocation.subInvocations().length !== 0) return { ok: false, reason: "sub-invocations" };
    if (call.args().length !== 1) return { ok: false, reason: "arguments" };
    if (args && !call.args()[0].toXDR().equals(args.toXDR())) return { ok: false, reason: "arguments" };
    args = call.args()[0];
  }
  const fields = args && readArgs(args);
  if (!args || !fields) return { ok: false, reason: "arguments" };
  if (fields.home_domain !== expected.homeDomain) return { ok: false, reason: "home-domain" };
  if (fields.web_auth_domain !== expected.webAuthDomain) return { ok: false, reason: "web-auth-domain" };
  if (fields.web_auth_domain_account !== expected.serverAccount) return { ok: false, reason: "server-account" };
  if (!StrKey.isValidContract(fields.account) || (expected.account && fields.account !== expected.account)) {
    return { ok: false, reason: "account" };
  }

  const serverEntry = entries[addresses.indexOf(expected.serverAccount)];
  const clientEntry = entries[addresses.indexOf(fields.account)];
  if (!serverEntry || !clientEntry) return { ok: false, reason: "credentials" };
  if (!signedBy(serverEntry, expected.serverAccount, expected.networkPassphrase)) return { ok: false, reason: "server-signature" };

  return { ok: true, account: fields.account, nonce: fields.nonce, args, serverEntry, clientEntry };
}

/** Simulation needs a source account but never loads it. */
const NULL_ACCOUNT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

/**
 * The transaction both sides simulate, never submit: one call of
 * `web_auth_verify(args)` on the web-auth contract, carrying `entries`.
 */
export function webAuthVerifyTx(
  expected: Pick<Sep45Expected, "contractId" | "networkPassphrase">,
  args: xdr.ScVal,
  entries: xdr.SorobanAuthorizationEntry[],
) {
  const call = new Contract(expected.contractId).call(WEB_AUTH_FUNCTION, args);
  call.body().invokeHostFunctionOp().auth(entries);
  return new TransactionBuilder(new Account(NULL_ACCOUNT, "0"), { fee: BASE_FEE, networkPassphrase: expected.networkPassphrase })
    .addOperation(call)
    .setTimeout(60)
    .build();
}

/**
 * SEP-45's check on the app's own simulation, so that signing in has no side
 * effect: the call may write only the two accounts' authorization nonces.
 *
 * Simulation restores archived entries by listing them among the writes
 * (`archivedSorobanEntries` holds their indices): the web-auth contract's
 * instance, as SEP-45 foresees, but equally a wallet's own instance, storage
 * or code after a long absence. A restore brings an entry back unchanged, so
 * those are skipped. Any other write is refused.
 */
export function writesOnlyNonces(
  data: xdr.SorobanTransactionData,
  expected: Pick<Sep45Expected, "serverAccount"> & { account: string },
): boolean {
  const restored = new Set(data.ext().switch() === 1 ? data.ext().resourceExt().archivedSorobanEntries() : []);
  return data
    .resources()
    .footprint()
    .readWrite()
    .every((ledgerKey, index) => {
      if (restored.has(index)) return true;
      if (ledgerKey.switch().name !== "contractData") return false;
      const entry = ledgerKey.contractData();
      const owner = Address.fromScAddress(entry.contract()).toString();
      return entry.key().switch().name === "scvLedgerKeyNonce" && (owner === expected.account || owner === expected.serverAccount);
    });
}
