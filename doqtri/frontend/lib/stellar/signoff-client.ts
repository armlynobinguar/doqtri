/**
 * DoqtriSignoff reads and writes (WP-4.8, DOQ-62). Writes take the registry
 * client's signing paths unchanged (contract-client.ts `send`): a `G…`
 * wallet signs and pays after the fee step, a `C…` passkey wallet signs its
 * auth entry and /api/chain/relay submits it (paid through the FeeForwarder
 * where users pay, sponsored elsewhere). Contract errors are read from the
 * simulation and reported before any wallet prompt opens.
 *
 * Only callable when SIGNOFF_CONTRACT_ID is set; the UI hides the feature
 * otherwise.
 */
import type { contract } from "@stellar/stellar-sdk";
import { Buffer, Client, type Attestation, type Reviewer } from "@/lib/bindings/doqtri-signoff";
import { NETWORK_PASSPHRASE, RPC_URL, SIGNOFF_CONTRACT_ID } from "@/lib/stellar/config";
import { buildChecked, preflight, send, simulationError, type WriteReceipt } from "@/lib/stellar/contract-client";
import { DoqtriError, mapWalletError } from "@/lib/stellar/errors";
import { hexToBytes32, sha256Hex } from "@/lib/stellar/hash";
import { signSorobanTx } from "@/lib/wallet";
import { StrKey } from "@stellar/stellar-sdk";

/** The contract's errors 1-7 (signoff/README.md), worded for the person signing. */
export const SIGNOFF_ERRORS: Record<number, [code: string, message: string]> = {
  1: ["NOT_FOUND", "This note isn't anchored on-chain yet. Anchor it first."],
  2: ["NOT_REVIEWER", "That wallet isn't a reviewer of this note."],
  3: ["REVIEWER_EXISTS", "That address is already a reviewer of this note."],
  4: ["TOO_MANY_REVIEWERS", "This note already has 20 reviewers, the most it can have."],
  5: ["INVALID_VERSION", "That version of the note isn't on the registry."],
  6: ["ALREADY_SIGNED", "You've already signed off on this version."],
  7: ["TOO_MANY_SIGNOFFS", "This version already has 50 sign-offs, the most it can hold."],
};

const NOT_AUTHORIZED =
  "Only the note's on-chain owner can change its reviewers (for a workspace note on-chain, the workspace's owner).";

/**
 * Any failure on a sign-off write, as a DoqtriError. A contract error code
 * maps through SIGNOFF_ERRORS first: the generic mapper would read #1 and
 * #2 as the registry's errors.
 */
export function signoffError(error: unknown): DoqtriError {
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const code = /Error\(Contract, #(\d+)\)/i.exec(raw)?.[1];
  const entry = code ? SIGNOFF_ERRORS[Number(code)] : undefined;
  if (entry) return new DoqtriError(entry[0], entry[1]);
  // A signature from someone other than the one require_auth asks for.
  if (/Error\(Auth|needsNonInvokerSigningBy/i.test(raw)) return new DoqtriError("NOT_AUTHORIZED", NOT_AUTHORIZED);
  return mapWalletError(error);
}

/** The note hash `attest` records: SHA-256 of the note's UTF-8, or 32 zero bytes with no note. */
export async function noteHash(note: string): Promise<string> {
  return note.trim() === "" ? ZERO_HASH : sha256Hex(note);
}

export const ZERO_HASH = "0".repeat(64);

/**
 * Why a sign-off on `pageVersion` must not be sent, or null when it may: the
 * audit page is cached, so the registry may have a newer version by now
 * (`current`, null when it couldn't be read).
 */
export function signoffVersionProblem(pageVersion: number, current: number | null): string | null {
  if (current === null) return "The note's current version couldn't be read from the ledger. Try again in a moment.";
  return current === pageVersion ? null : `A newer version (v${current}) was anchored; reload to sign off on it.`;
}

export function isStellarAddress(address: string): boolean {
  return StrKey.isValidEd25519PublicKey(address) || StrKey.isValidContract(address);
}

export type SignoffReviewer = { reviewer: string; addedBy: string; addedAt: number; addedLedger: number };
export type SignoffAttestation = {
  version: number;
  reviewer: string;
  noteHash: string;
  contentHash: string | null;
  ledger: number;
  timestamp: number;
};

function contractId(): string {
  if (!SIGNOFF_CONTRACT_ID) throw new DoqtriError("UNAVAILABLE", "Review sign-off isn't available on this network.");
  return SIGNOFF_CONTRACT_ID;
}

function client(source?: string): Client {
  const base = { contractId: contractId(), networkPassphrase: NETWORK_PASSPHRASE, rpcUrl: RPC_URL };
  // A smart wallet can't be a transaction source; the relay supplies one.
  if (!source || StrKey.isValidContract(source)) return new Client(base);
  return new Client({
    ...base,
    publicKey: source,
    signTransaction: async (xdr, opts) => ({ signedTxXdr: await signSorobanTx(xdr, opts?.address ?? source) }),
  });
}

const hex = (bytes: Buffer | Uint8Array) => Buffer.from(bytes).toString("hex");

function toReviewer(r: Reviewer): SignoffReviewer {
  return { reviewer: String(r.reviewer), addedBy: String(r.added_by), addedAt: Number(r.added_at), addedLedger: Number(r.added_ledger) };
}

function toAttestation(a: Attestation): SignoffAttestation {
  return {
    version: Number(a.version),
    reviewer: String(a.reviewer),
    noteHash: hex(a.note_hash),
    contentHash: a.content_hash ? hex(a.content_hash) : null,
    ledger: Number(a.ledger),
    timestamp: Number(a.timestamp),
  };
}

/** Throws the contract's own reason when the simulation already failed. */
function assertSimulates(tx: contract.AssembledTransaction<unknown>): void {
  const error = simulationError(tx);
  if (error) throw signoffError(new Error(error));
}

async function write(
  source: string,
  build: (c: Client) => Promise<contract.AssembledTransaction<unknown>>,
): Promise<WriteReceipt> {
  try {
    const { tx, balance } = await buildChecked(source, () => build(client(source)));
    assertSimulates(tx);
    preflight(balance, tx);
    return await send(source, tx, false);
  } catch (e) {
    throw signoffError(e);
  }
}

/** The contract's spec, for encoding and decoding without a network (DOQ-75). */
function spec() {
  // The spec doesn't depend on which deployment it is; any id will do.
  return new Client({
    contractId: SIGNOFF_CONTRACT_ID || "CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD",
    networkPassphrase: NETWORK_PASSPHRASE,
    rpcUrl: RPC_URL,
  }).spec;
}

/** `get_reviewers`'s return value (base64 XDR), decoded as the reads do. */
export function decodeReviewers(retvalXdr: string): SignoffReviewer[] {
  return (spec().funcResToNative("get_reviewers", retvalXdr) as Reviewer[]).map(toReviewer);
}

/** `get_attestations`'s return value (base64 XDR), decoded as the reads do. */
export function decodeAttestations(retvalXdr: string): SignoffAttestation[] {
  return (spec().funcResToNative("get_attestations", retvalXdr) as Attestation[]).map(toAttestation);
}

/** The arguments `attest` sends, as ScVals in call order. */
export function encodeAttestArgs(docId: string, version: number, reviewer: string, noteHashHex: string) {
  return spec().funcArgsToScVals("attest", {
    doc_id: docId,
    version,
    reviewer,
    note_hash: Buffer.from(hexToBytes32(noteHashHex)),
  });
}

export const DoqtriSignoff = {
  /** The note's current reviewers, in the order they were named. Throws on transport errors. */
  async getReviewers(docId: string): Promise<SignoffReviewer[]> {
    const tx = await client().get_reviewers({ doc_id: docId });
    return (tx.result ?? []).map(toReviewer);
  },

  /** Every attestation on one version, in signing order. Throws on transport errors. */
  async getAttestations(docId: string, version: number): Promise<SignoffAttestation[]> {
    const tx = await client().get_attestations({ doc_id: docId, version });
    return (tx.result ?? []).map(toAttestation);
  },

  /** Signed by the registry's owner of the note (for an assigned note, its workspace's owner). */
  addReviewer(source: string, docId: string, reviewer: string): Promise<WriteReceipt> {
    return write(source, (c) => c.add_reviewer({ doc_id: docId, reviewer }));
  },

  removeReviewer(source: string, docId: string, reviewer: string): Promise<WriteReceipt> {
    return write(source, (c) => c.remove_reviewer({ doc_id: docId, reviewer }));
  },

  /** `source` signs off on `version` as the reviewer; `noteHashHex` from noteHash(). */
  attest(source: string, docId: string, version: number, noteHashHex: string): Promise<WriteReceipt> {
    return write(source, (c) =>
      c.attest({ doc_id: docId, version, reviewer: source, note_hash: Buffer.from(hexToBytes32(noteHashHex)) }),
    );
  },
};
