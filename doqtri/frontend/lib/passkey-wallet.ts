"use client";

/**
 * Passkey smart wallets in the browser (progress/002).
 *
 * smart-account-kit runs the WebAuthn ceremony and builds the deploy; the
 * relay (/api/chain/relay) validates it and submits it through Channels, so
 * the user pays nothing and never sees XLM. Like lib/wallet.ts, the kit is
 * imported lazily: it touches browser-only APIs and is only needed when an
 * email user creates or uses a wallet.
 */
import {
  Account,
  Address,
  Contract,
  hash,
  nativeToScVal,
  rpc,
  TransactionBuilder,
  xdr,
  type contract,
} from "@stellar/stellar-sdk";
import { formatXlm, xlmBalanceStroops } from "@/lib/stellar/wallet-balance";
import { confirmFee, feePreview } from "@/lib/stellar/fee-preview";
import { Buffer } from "buffer";
import type { WalletPasskey } from "@/lib/types";
import { HORIZON_URL, NETWORK_PASSPHRASE, RPC_URL } from "@/lib/stellar/config";
import {
  DOQTRI_RELAYER,
  FEE_FORWARDER,
  INDEXER_PATH,
  MAX_USER_FEE_STROOPS,
  NATIVE_XLM,
  RELAY_INCLUSION_FEE_STROOPS,
  RELAY_PATH,
  SMART_ACCOUNT_WASM_HASH,
  THRESHOLD_POLICY,
  WEBAUTHN_VERIFIER,
} from "@/lib/stellar/smart-wallet-config";

type Kit = InstanceType<typeof import("smart-account-kit").SmartAccountKit>;

/** Threshold 1: any one of the wallet's passkeys can sign (backups, phase 7). */
const WALLET_POLICY = { address: THRESHOLD_POLICY, type: "threshold" as const, installParams: { threshold: 1 } };

type Storage = InstanceType<typeof import("smart-account-kit").IndexedDBStorage>;

/**
 * Passkeys the next "pick a passkey" prompt may offer. The kit asks for any
 * passkey on this site, so a device holding another Doqtri account's passkey
 * would offer that one (it cannot sign for this wallet). While this is set,
 * the prompt lists only the signed-in wallet's passkeys, and a device with
 * none of them says so and offers another device instead.
 */
let pickFrom: string[] | null = null;

let kitPromise: Promise<{ kit: Kit; storage: Storage }> | null = null;

async function kitAndStorage(): Promise<{ kit: Kit; storage: Storage }> {
  if (typeof window === "undefined") throw new Error("Passkey wallets need a browser.");
  kitPromise ??= Promise.all([import("smart-account-kit"), import("@simplewebauthn/browser")]).then(
    ([{ SmartAccountKit, IndexedDBStorage }, { startRegistration, startAuthentication }]) => {
    // Keeps the verified connection across reloads (the kit's session lasts
    // 7 days), so a returning user's next write needs one passkey prompt to
    // sign instead of a second one to re-prove ownership.
    const storage = new IndexedDBStorage();
    return {
      storage,
      kit: new SmartAccountKit({
        storage,
        webAuthn: {
          startRegistration,
          startAuthentication: (args) => {
            const { optionsJSON } = args;
            // Only the open-ended pick prompt is narrowed; signing already
            // names its passkey.
            if (!pickFrom || optionsJSON.allowCredentials?.length) return startAuthentication(args);
            return startAuthentication({
              ...args,
              optionsJSON: {
                ...optionsJSON,
                allowCredentials: pickFrom.map((id) => ({ id, type: "public-key" as const })),
              },
            });
          },
        },
        rpcUrl: RPC_URL,
        networkPassphrase: NETWORK_PASSPHRASE,
        accountWasmHash: SMART_ACCOUNT_WASM_HASH,
        webauthnVerifierAddress: WEBAUTHN_VERIFIER,
        rpName: "Doqtri",
        // Installed on every new wallet, and what the kit expects to find in a
        // wallet's constructor when it verifies the wallet before signing.
        defaultPolicies: [WALLET_POLICY],
        relayerUrl: RELAY_PATH,
        // Supabase (smart_wallets, wallet_passkeys) is the index, not Mercury.
        // The kit re-verifies every birth claim it gets from here on-chain.
        indexerUrl: INDEXER_PATH,
        // Creation transactions older than RPC's retention are read from here.
        horizonUrl: HORIZON_URL,
      }),
    };
    },
  );
  return kitPromise;
}

async function kit(): Promise<Kit> {
  return (await kitAndStorage()).kit;
}

/**
 * Loads the passkey kit ahead of the first write, so Save & anchor doesn't
 * also wait for the kit's code to download. Safe to call more than once.
 */
export function warmPasskeyWallet(): void {
  if (typeof window === "undefined") return;
  void kitAndStorage().catch(() => {
    // The first real use reports the error.
    kitPromise = null;
  });
}

/** True when this browser can create and use passkeys at all. */
export function passkeysSupported(): boolean {
  return typeof window !== "undefined" && typeof window.PublicKeyCredential === "function";
}

/**
 * Creates the passkey and deploys the wallet it controls. One biometric
 * prompt. Resolves once the deploy is confirmed on-chain and recorded.
 */
export async function createPasskeyWallet(email: string): Promise<{ address: string }> {
  if (!passkeysSupported()) {
    throw new Error("This browser can't create passkeys. Try a recent Chrome, Safari, Edge, or Firefox.");
  }
  let result;
  try {
    result = await (await kit()).createWallet("Doqtri", passkeyUserName(email), {
      autoSubmit: true,
      authenticatorSelection: { residentKey: "required" },
    });
  } catch (error) {
    throw new Error(passkeyErrorMessage(error, "Your wallet could not be created. Try again."));
  }
  if (!result.submitResult?.success) {
    throw new Error(result.submitResult?.error?.message || "Your wallet could not be created. Try again.");
  }
  return { address: result.contractId };
}

/**
 * The kit makes the WebAuthn user id from `${userName}:${Date.now()}:${Math.random()}`
 * and WebAuthn rejects ids over 64 bytes ("User ID was not between 1 and 64
 * characters"). The timestamp and random number take up to ~35 bytes, so the
 * name — which the passkey picker also shows — is capped at 28 bytes.
 */
export function passkeyUserName(email: string, maxBytes = 28): string {
  const encoder = new TextEncoder();
  if (encoder.encode(email).length <= maxBytes) return email;
  let name = email;
  while (encoder.encode(`${name}...`).length > maxBytes) name = name.slice(0, -1);
  return `${name}...`;
}

/** WebAuthn errors are DOMExceptions with terse names; say what happened. */
function passkeyErrorMessage(error: unknown, fallback: string): string {
  const name = (error as { name?: string })?.name;
  if (name === "NotAllowedError") return "The passkey prompt was cancelled.";
  if (name === "InvalidStateError") return "This device already has a passkey for that account.";
  if (name === "SecurityError") return "Passkeys aren't allowed on this address. Open Doqtri at its usual web address.";
  return error instanceof Error && error.message ? error.message : fallback;
}

/** What the browser needs to sign as an email user's wallet. */
export type PasskeyWalletRef = { address: string; createdTx: string; passkeys: WalletPasskey[] };

/**
 * The signed-in user's wallet, set by WalletProvider from the server-loaded
 * identity. The registry client only receives an address (`C…`), the same
 * way it does for Freighter, and looks the passkey up here.
 */
let current: PasskeyWalletRef | null = null;

export function setPasskeyWallet(wallet: PasskeyWalletRef | null): void {
  current = wallet;
}

export function passkeyWalletFor(address: string): PasskeyWalletRef {
  if (!current || current.address !== address) {
    throw new Error("This passkey wallet isn't the one signed in here. Reload and try again.");
  }
  return current;
}

/**
 * The wallet's creation, read from its public creation transaction: the
 * ledger it landed in and the hash of its constructor arguments (the kit's
 * `constructorArgsHash`). Channels wraps transactions in a fee bump.
 */
async function walletBirth(createdTx: string): Promise<{ ledger: number; argsHash: string }> {
  const res = await fetch(`${HORIZON_URL}/transactions/${createdTx}`);
  if (!res.ok) throw new Error("Your wallet's history could not be read right now. Try again.");
  const body = (await res.json()) as { ledger: number; envelope_xdr: string };
  const envelope = xdr.TransactionEnvelope.fromXDR(body.envelope_xdr, "base64");
  const tx =
    envelope.switch().name === "envelopeTypeTxFeeBump"
      ? envelope.feeBump().tx().innerTx().v1().tx()
      : envelope.v1().tx();
  const args = tx.operations()[0].body().invokeHostFunctionOp().hostFunction().createContractV2().constructorArgs();
  return { ledger: body.ledger, argsHash: hash(xdr.ScVal.scvVec([...args]).toXDR()).toString("hex") };
}

/**
 * The kit only connects a backup passkey on the device that added it: there
 * it keeps a local record that the passkey belongs to the wallet. On any other
 * device (the case backups exist for) it would look for a wallet derived from
 * the backup passkey and fail. So before the user picks a passkey here, write
 * those records from the server's list — which only the relay writes, after
 * the wallet itself approved each passkey on-chain. The kit still checks the
 * wallet's creation against the ledger and that the chosen passkey is a live
 * signer on the wallet; the contract still verifies every signature.
 */
async function rememberWalletPasskeys(storage: Storage, wallet: PasskeyWalletRef): Promise<void> {
  const missing: WalletPasskey[] = [];
  for (const passkey of wallet.passkeys) {
    if (!(await storage.get(passkey.credentialId))) missing.push(passkey);
  }
  if (missing.length === 0) return;
  const birth = await walletBirth(wallet.createdTx);
  for (const passkey of missing) {
    await storage.save({
      credentialId: passkey.credentialId,
      publicKey: Uint8Array.from(Buffer.from(passkey.publicKey, "hex")),
      contractId: wallet.address,
      createdAt: Date.parse(passkey.createdAt) || Date.now(),
      isPrimary: false,
      associationVerified: true,
      contextRuleId: 0,
      deploymentStatus: "deployed",
      birthWasmHash: SMART_ACCOUNT_WASM_HASH,
      creationTransactionHash: wallet.createdTx,
      creationLedger: birth.ledger,
      birthConstructorArgsHash: birth.argsHash,
    });
  }
}

/** Shown when the pick prompt fails: cancelled, or no passkey for this wallet here. */
export const NO_PASSKEY_HERE =
  "No passkey for this wallet was used. If this device doesn't have one, add it from a device that does: " +
  "open Doqtri there, go to Passkeys → Add a passkey, choose “Use a phone or tablet”, and scan the QR code with this device.";

/**
 * Connects the kit to `wallet` using a passkey this device can actually use,
 * and returns that passkey's credential id. The kit signs with exactly one
 * named passkey, so with backups we first have to learn which one is here:
 * 1. already connected with one of the wallet's passkeys: nothing to do;
 * 2. a stored session (IndexedDB, 7 days): silent reconnect;
 * 3. otherwise one prompt where the user picks a passkey — on this device, on
 *    a phone over the browser's QR flow, or on a security key.
 */
async function connectWith(k: Kit, wallet: PasskeyWalletRef): Promise<string> {
  const { storage } = await kitAndStorage();
  const ids = new Set(wallet.passkeys.map((p) => p.credentialId));
  const usable = () =>
    k.contractId === wallet.address && k.credentialId !== undefined && ids.has(k.credentialId);
  if (usable()) return k.credentialId!;

  try {
    await k.connectWallet();
  } catch {
    // No usable stored session; fall through to asking.
  }
  if (usable()) return k.credentialId!;

  try {
    await rememberWalletPasskeys(storage, wallet);
    pickFrom = [...ids];
    await k.connectWallet({ fresh: true });
  } catch (error) {
    if ((error as { name?: string })?.name === "NotAllowedError") throw new Error(NO_PASSKEY_HERE);
    throw new Error(passkeyErrorMessage(error, "Your passkey wallet could not be opened."));
  } finally {
    pickFrom = null;
  }
  if (!usable()) {
    await k.disconnect().catch(() => {});
    throw new Error("That passkey isn't one of this wallet's passkeys. Choose a passkey you added to Doqtri.");
  }
  return k.credentialId!;
}

/**
 * Signs `tx`'s auth entry for the wallet with its passkey and relays it; the
 * relay validates, pays, submits, and waits for the ledger. Returns the hash.
 *
 * `tx` must be built without a `publicKey`: the wallet only authorizes the
 * call, and Channels supplies the transaction source and fee.
 */
export async function signAndRelay<T>(tx: contract.AssembledTransaction<T>, wallet: PasskeyWalletRef): Promise<string> {
  const k = await kit();
  const credentialId = await connectWith(k, wallet);
  let result;
  try {
    result = await k.signAndSubmit(tx, { credentialId });
  } catch (error) {
    throw new Error(passkeyErrorMessage(error, "Signing with your passkey failed."));
  }
  if (!result.success) throw new Error(result.error?.message || "The transaction could not be submitted.");
  return result.hash;
}

/**
 * Adds a passkey to the wallet: the browser creates it (the user picks this
 * device, a phone, or a security key), then a passkey the wallet already
 * accepts approves `add_signer`. Two prompts, plus one to pick an existing
 * passkey if this device has no session.
 */
export async function addPasskey(wallet: PasskeyWalletRef, email: string): Promise<void> {
  const k = await kit();
  await connectWith(k, wallet);
  let result;
  try {
    const { transaction } = await k.signers.addPasskey(0, "Doqtri", passkeyUserName(email));
    result = await k.signAndSubmitAdmin(transaction);
  } catch (error) {
    throw new Error(passkeyErrorMessage(error, "The passkey could not be added."));
  }
  if (!result.success) {
    // The new passkey may already exist on the device even though the wallet
    // never accepted it; it does nothing until it is added.
    throw new Error(result.error?.message || "The passkey could not be added to your wallet.");
  }
}

/** The browser `buffer` polyfill has no "base64url" encoding. */
function fromBase64Url(value: string): Buffer {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(base64 + "=".repeat((4 - (base64.length % 4)) % 4), "base64");
}

/** Removes a passkey from the wallet, approved by any passkey it accepts. */
export async function removePasskey(wallet: PasskeyWalletRef, credentialId: string): Promise<void> {
  const passkey = wallet.passkeys.find((p) => p.credentialId === credentialId);
  if (!passkey) throw new Error("That passkey isn't on this wallet.");
  if (wallet.passkeys.length <= 1) throw new Error("You can't remove your only passkey.");
  const k = await kit();
  await connectWith(k, wallet);
  const keyData = Buffer.concat([Buffer.from(passkey.publicKey, "hex"), fromBase64Url(credentialId)]);
  let result;
  try {
    const transaction = await k.signers.remove(0, { tag: "External", values: [WEBAUTHN_VERIFIER, keyData] });
    result = await k.signAndSubmitAdmin(transaction);
  } catch (error) {
    throw new Error(passkeyErrorMessage(error, "The passkey could not be removed."));
  }
  if (!result.success) throw new Error(result.error?.message || "The passkey could not be removed.");
}

// ---------------------------------------------------------------------------
// User-paid writes (progress/003): the wallet pays its own fee through the
// FeeForwarder, and Doqtri's relayer submits it.

/** How long the user's fee approval stays valid, in ledgers (~1.5 hours). */
const FEE_APPROVAL_LEDGERS = 1_000;
const NULL_ACCOUNT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

/** One context rule id per call the wallet authorizes: the root and every sub-call. */
function callsIn(invocation: xdr.SorobanAuthorizedInvocation): number {
  return 1 + invocation.subInvocations().reduce((n, sub) => n + callsIn(sub), 0);
}

/**
 * `pending`: the relay answered 202. The network accepted the write but no
 * ledger had it within the relay's ~20 s poll; it is indexed as pending and
 * settled by the chain-jobs run (DOQ-5), so it is not a failure.
 */
export type PaidWrite = { hash: string; feeStroops: bigint; pending: boolean };

/** The relay's answer to a paid write; throws its error unless it took the write. */
export function paidWriteFromRelay(
  res: Pick<Response, "ok" | "status">,
  body: { success?: boolean; error?: string; data?: { hash?: string; status?: string; feeStroops?: string } },
): PaidWrite {
  if (!res.ok || !body.success || !body.data?.hash) {
    throw new Error(body.error || "The write could not be submitted.");
  }
  return {
    hash: body.data.hash,
    feeStroops: BigInt(body.data.feeStroops ?? "0"),
    pending: res.status === 202 || body.data.status === "pending",
  };
}

/**
 * Wraps `tx`'s registry call in `forward(...)` so the wallet pays for it, has
 * the passkey sign the wallet's approval (one prompt), and sends it to the
 * relay, which prices and submits it. `tx` must be built without a source.
 *
 * `maxFee` is the most the user approves paying; market writes cost more than
 * registry writes and pass their own. `alsoSpendsXlm` is XLM the call itself
 * moves (an XLM tip or price), which the balance must cover on top of the fee.
 */
export async function payAndRelay<T>(
  tx: contract.AssembledTransaction<T>,
  wallet: PasskeyWalletRef,
  { maxFee = MAX_USER_FEE_STROOPS, alsoSpendsXlm = BigInt(0) }: { maxFee?: bigint; alsoSpendsXlm?: bigint } = {},
): Promise<PaidWrite> {
  if (!FEE_FORWARDER || !DOQTRI_RELAYER) throw new Error("Paid writes aren't available on this network.");
  const op = tx.built?.operations[0] as { func?: xdr.HostFunction } | undefined;
  if (!op?.func || op.func.switch().name !== "hostFunctionTypeInvokeContract") {
    throw new Error("Nothing to sign for this note.");
  }
  const call = op.func.invokeContract();

  const server = new rpc.Server(RPC_URL);
  // Independent reads, each a network round trip: run them together.
  const [balance, { sequence }] = await Promise.all([xlmBalanceStroops(wallet.address), server.getLatestLedger()]);
  if (balance < maxFee + alsoSpendsXlm) {
    throw new Error(`Your wallet has ${formatXlm(balance)} XLM, not enough for this write. Use Top up in the account menu.`);
  }
  const forward = new Contract(FEE_FORWARDER).call(
    "forward",
    Address.fromString(NATIVE_XLM).toScVal(),
    nativeToScVal(BigInt(1), { type: "i128" }), // the relay sets the real fee
    nativeToScVal(maxFee, { type: "i128" }),
    nativeToScVal(sequence + FEE_APPROVAL_LEDGERS, { type: "u32" }),
    Address.fromScAddress(call.contractAddress()).toScVal(),
    xdr.ScVal.scvSymbol(call.functionName().toString()),
    xdr.ScVal.scvVec(call.args()),
    Address.fromString(wallet.address).toScVal(),
    Address.fromString(DOQTRI_RELAYER).toScVal(),
  );
  const draft = new TransactionBuilder(new Account(NULL_ACCOUNT, "0"), { fee: "100", networkPassphrase: NETWORK_PASSPHRASE })
    .addOperation(forward)
    .setTimeout(60)
    .build();
  const simulation = await server.simulateTransaction(draft);
  if (!rpc.Api.isSimulationSuccess(simulation) || !simulation.result) {
    throw new Error("This write would fail on-chain. Reload and try again.");
  }
  const func = (draft.operations[0] as unknown as { func: xdr.HostFunction }).func;
  const walletEntry = simulation.result.auth.find(
    (entry) =>
      entry.credentials().switch().name === "sorobanCredentialsAddress" &&
      Address.fromScAddress(entry.credentials().address().address()).toString() === wallet.address,
  );
  if (!walletEntry) throw new Error("This write doesn't need your wallet's approval.");

  // The relay charges the resource fee it measures plus its fixed inclusion
  // fee, never above maxFee. This simulation has no passkey signature yet, so
  // the relay's measure comes out somewhat higher (DOQ-67).
  await confirmFee(
    feePreview({
      minResourceFee: simulation.minResourceFee,
      inclusionBid: BigInt(RELAY_INCLUSION_FEE_STROOPS),
      maxAuthorized: maxFee,
      relay: true,
    }),
  );

  const k = await kit();
  await connectWith(k, wallet);
  let signed: xdr.SorobanAuthorizationEntry;
  try {
    signed = await k.signAuthEntry(walletEntry, {
      contextRuleIds: Array(callsIn(walletEntry.rootInvocation())).fill(0),
    });
  } catch (error) {
    throw new Error(passkeyErrorMessage(error, "Signing with your passkey failed."));
  }

  const res = await fetch(RELAY_PATH, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ func: func.toXDR("base64"), auth: [signed.toXDR("base64")] }),
  });
  return paidWriteFromRelay(res, await res.json().catch(() => ({})));
}

/**
 * Has the wallet's passkey sign one auth entry, valid until `validUntilLedger`,
 * for a call someone else submits: a workspace transfer needs both owners'
 * approvals in one transaction (D-29), so neither can be relayed alone.
 */
export async function signPasskeyAuthEntry(
  wallet: PasskeyWalletRef,
  entry: xdr.SorobanAuthorizationEntry,
  validUntilLedger: number,
): Promise<xdr.SorobanAuthorizationEntry> {
  const k = await kit();
  const credentialId = await connectWith(k, wallet);
  try {
    return await k.signAuthEntry(entry, {
      credentialId,
      expiration: validUntilLedger,
      contextRuleIds: Array(callsIn(entry.rootInvocation())).fill(0),
    });
  } catch (error) {
    throw new Error(passkeyErrorMessage(error, "Signing with your passkey failed."));
  }
}

/**
 * Signed out (SEP-45 sign-in, WP-4.8, DOQ-66): opens whichever wallet a
 * passkey on this device controls and returns its address. A stored kit
 * session (7 days) reconnects silently; otherwise the browser asks which
 * passkey. The kit verifies the wallet's birth on-chain either way.
 *
 * shortcut: the wallet index (INDEXER_PATH) is signed-in only, so this works
 * only on a device that has already used the wallet; a new device needs a
 * public, rate-limited lookup before it can sign in with a passkey alone.
 */
export async function connectPasskeyForSignIn(): Promise<string> {
  const k = await kit();
  try {
    await k.connectWallet({ prompt: true });
  } catch (error) {
    if ((error as { name?: string })?.name === "NotAllowedError") throw new Error("The passkey prompt was cancelled.");
    throw new Error(
      "This device does not know your passkey wallet yet. Sign in with your email and use your wallet here once.",
    );
  }
  if (!k.contractId || !k.credentialId) throw new Error("Your passkey wallet could not be opened.");
  return k.contractId;
}

/**
 * Signs the SEP-45 challenge entry with the passkey connectPasskeyForSignIn
 * connected. A failure forgets the connection, so the next try asks which
 * passkey to use instead of repeating a stored one.
 */
export async function signPasskeySignInEntry(
  entry: xdr.SorobanAuthorizationEntry,
  validUntilLedger: number,
): Promise<xdr.SorobanAuthorizationEntry> {
  const k = await kit();
  if (!k.credentialId) throw new Error("Your passkey wallet could not be opened.");
  try {
    // The Default rule (id 0), as every other signature of the wallet: web_auth_verify is one call.
    return await k.signAuthEntry(entry, { credentialId: k.credentialId, expiration: validUntilLedger, contextRuleIds: [0] });
  } catch (error) {
    await k.disconnect().catch(() => {});
    throw new Error(passkeyErrorMessage(error, "Signing with your passkey failed."));
  }
}
