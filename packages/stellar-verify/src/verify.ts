// The four checks. Each reads only public Soroban RPC and comes back as one of
//   match        the claim holds on chain
//   mismatch     the chain contradicts it (a changed byte, no such attestation, ...)
//   unavailable  the chain can't say right now: RPC down, an archived entry, or
//                a transaction older than the RPC's retention window
// with `reasons` saying why. Refusals (bad input, another network or
// contract) are thrown as VerifyError instead.

import { readFile } from "node:fs/promises";
import { StrKey, rpc, scValToNative } from "@stellar/stellar-sdk";

import { validateBundle, type Bundle } from "./bundle.ts";
import { Chain, REGISTRY_DOCUMENT_NOT_FOUND, Unavailable, VerifyError, message, versionWrite, type VerifyOptions } from "./chain.ts";
import { sha256Hex } from "./hash.ts";

export type Outcome = "match" | "mismatch" | "unavailable";

/** The registry's record of a document: its latest version only. */
export interface OnChainDocument {
  version: number;
  sha256: string;
  owner: string;
  /** Unix seconds of the last version change. */
  updatedAt: number;
}

interface Base {
  result: Outcome;
  reasons: string[];
  network: string;
  registry: string;
}

export interface DocumentVerification extends Base {
  docId: string;
  document: OnChainDocument | null;
}

export interface FileVerification extends DocumentVerification {
  /** The file's SHA-256. */
  sha256: string;
}

export interface TransactionCheck {
  result: Outcome;
  reason: string;
  txHash: string;
  ledger?: number;
  fn?: string;
}

export interface BundleVerification extends Base {
  docId: string;
  version: number;
  sha256: string;
  document: OnChainDocument | null;
  transaction: TransactionCheck | null;
  /** The file's SHA-256, when a file was checked against the bundle. */
  fileSha256?: string;
}

export interface OnChainAttestation {
  version: number;
  reviewer: string;
  noteHash: string;
  /** The registry's hash for this version when signed, or null for an older version. */
  contentHash: string | null;
  ledger: number;
  timestamp: number;
}

export interface AttestationVerification {
  result: Outcome;
  reasons: string[];
  network: string;
  signoff: string;
  docId: string;
  version: number;
  reviewer: string;
  attestation: OnChainAttestation | null;
  /** Whether the reviewer is on the document's current reviewer list; null when not read. */
  reviewerListed: boolean | null;
}

const DOC_ID = /^[A-Za-z0-9_-]{1,64}$/;

function checkDocId(docId: string): void {
  if (typeof docId !== "string" || !DOC_ID.test(docId)) {
    throw new VerifyError("BAD_INPUT", `not a Doqtri document id: ${JSON.stringify(docId)}`);
  }
}

function hex(v: unknown): string {
  return Buffer.from(v as Uint8Array).toString("hex");
}

/** get_document, or null when the registry has no such document. */
async function readDocument(chain: Chain, docId: string): Promise<OnChainDocument | null> {
  const r = await chain.readRegistry("get_document", { doc_id: docId });
  if (!r.ok) {
    if (r.code === REGISTRY_DOCUMENT_NOT_FOUND) return null;
    throw new Unavailable(`get_document: unexpected contract error #${r.code}`);
  }
  const d = r.value as { version: number; content_hash: Uint8Array; owner: string; updated_at: bigint };
  return { version: d.version, sha256: hex(d.content_hash), owner: d.owner, updatedAt: Number(d.updated_at) };
}

/** Is `docId` anchored on the registry, and (optionally) at this hash and version? */
export async function verifyDocument(
  docId: string,
  options: VerifyOptions & { expected?: { sha256?: string; version?: number } } = {},
): Promise<DocumentVerification> {
  checkDocId(docId);
  const chain = new Chain(options);
  const base = { network: chain.config.passphrase, registry: chain.config.registry, docId };
  let document: OnChainDocument | null;
  try {
    document = await readDocument(chain, docId);
  } catch (e) {
    if (e instanceof Unavailable) return { ...base, result: "unavailable", reasons: [e.message], document: null };
    throw e;
  }
  if (!document) {
    return { ...base, result: "mismatch", reasons: [`${docId} is not anchored on registry ${chain.config.registry}`], document };
  }
  const reasons: string[] = [];
  const { sha256, version } = options.expected ?? {};
  if (sha256 !== undefined && sha256.toLowerCase() !== document.sha256) {
    reasons.push(
      `SHA-256 ${sha256.toLowerCase()} differs from the anchored hash of the current version v${document.version}, ${document.sha256}. ` +
        "The registry keeps only the latest hash; an older version is checked with its bundle (doqtri-verify bundle).",
    );
  }
  if (version !== undefined && version !== document.version) {
    reasons.push(`the current version on chain is v${document.version}, expected v${version}`);
  }
  if (reasons.length) return { ...base, result: "mismatch", reasons, document };
  return { ...base, result: "match", reasons: [`anchored at v${document.version} with SHA-256 ${document.sha256}`], document };
}

/** Does this file (a path or its bytes) hash to the document's current anchored hash? */
export async function verifyFile(
  file: string | Uint8Array,
  docId: string,
  options: VerifyOptions = {},
): Promise<FileVerification> {
  const sha256 = sha256Hex(await fileBytes(file));
  return { ...(await verifyDocument(docId, { ...options, expected: { sha256 } })), sha256 };
}

async function fileBytes(file: string | Uint8Array): Promise<Uint8Array> {
  if (typeof file !== "string") return file;
  try {
    return await readFile(file);
  } catch (e) {
    throw new VerifyError("BAD_INPUT", `cannot read ${file}: ${message(e)}`);
  }
}

/**
 * Checks an export bundle (an object or its JSON text): its network and
 * contracts must be the configured ones, then its hash and version against
 * the registry and its transaction against RPC. With `file`, the file must
 * also hash to the bundle's SHA-256.
 */
export async function verifyBundle(
  bundle: unknown,
  options: VerifyOptions & { file?: string | Uint8Array } = {},
): Promise<BundleVerification> {
  if (typeof bundle === "string") {
    try {
      bundle = JSON.parse(bundle);
    } catch (e) {
      throw new VerifyError("BAD_INPUT", `the bundle is not JSON: ${message(e)}`);
    }
  }
  const valid = validateBundle(bundle);
  if (!valid.ok) throw new VerifyError("BAD_INPUT", `not a doqtri-bundle/v1: ${valid.errors.join("; ")}`);
  const b = valid.bundle;
  const chain = new Chain(options);
  const { config } = chain;

  // The bundle's network and contracts are claims too: never the ones read.
  if (b.network_passphrase !== config.passphrase) {
    throw new VerifyError(
      "WRONG_NETWORK",
      `the bundle is for network ${JSON.stringify(b.network_passphrase)}, not the configured ${JSON.stringify(config.passphrase)}`,
    );
  }
  if (b.registry_contract_id !== config.registry) {
    throw new VerifyError(
      "WRONG_CONTRACT",
      `the bundle names registry ${b.registry_contract_id}, not the trusted ${config.registry}; pass --registry to check another deployment you trust`,
    );
  }
  if (b.signoff_contract_id !== null && b.signoff_contract_id !== config.signoff) {
    throw new VerifyError(
      "WRONG_CONTRACT",
      `the bundle names DoqtriSignoff ${b.signoff_contract_id}, not the trusted ${config.signoff}; pass --signoff to check another deployment you trust`,
    );
  }

  const out: BundleVerification = {
    result: "unavailable",
    reasons: [],
    network: config.passphrase,
    registry: config.registry,
    docId: b.doc_id,
    version: b.version,
    sha256: b.sha256,
    document: null,
    transaction: null,
  };
  const mismatches: string[] = [];
  const unavailable: string[] = [];

  if (options.file !== undefined) {
    out.fileSha256 = sha256Hex(await fileBytes(options.file));
    if (out.fileSha256 !== b.sha256) mismatches.push(`the file's SHA-256 ${out.fileSha256} is not the bundle's ${b.sha256}`);
  }

  // The registry state settles the current version; the transaction settles
  // an older one, whose hash the registry no longer holds.
  let stateMatch = false;
  try {
    out.document = await readDocument(chain, b.doc_id);
    const d = out.document;
    if (!d) mismatches.push(`${b.doc_id} is not anchored on registry ${config.registry}`);
    else if (d.version < b.version) mismatches.push(`the bundle claims v${b.version}, but the document is at v${d.version}`);
    else if (d.version === b.version) {
      if (d.sha256 === b.sha256) stateMatch = true;
      else mismatches.push(`v${b.version}'s anchored SHA-256 is ${d.sha256}, not the bundle's ${b.sha256}`);
    }
  } catch (e) {
    if (!(e instanceof Unavailable)) throw e;
    unavailable.push(e.message);
  }

  if (b.tx_hash) {
    out.transaction = await checkTransaction(chain, b);
    if (out.transaction.result === "mismatch") mismatches.push(out.transaction.reason);
  }

  if (mismatches.length) {
    out.result = "mismatch";
    out.reasons = mismatches;
  } else if (stateMatch) {
    out.result = "match";
    out.reasons = [`v${b.version} is the current version on chain, with SHA-256 ${b.sha256}`];
    if (out.transaction) out.reasons.push(out.transaction.reason);
  } else if (out.transaction?.result === "match") {
    out.result = "match";
    out.reasons = [out.transaction.reason, ...unavailable];
    if (out.document) out.reasons.push(`the document has since moved on to v${out.document.version}`);
  } else {
    out.result = "unavailable";
    out.reasons = [...unavailable];
    if (out.transaction) out.reasons.push(out.transaction.reason);
    else if (out.document) {
      out.reasons.push(
        `v${b.version} is older than the current v${out.document.version}, the registry keeps only the latest hash, and the bundle names no transaction`,
      );
    }
  }
  return out;
}

/** Did `b.tx_hash` anchor `b.sha256` as `b.version` of `b.doc_id`, in `b.ledger`? */
async function checkTransaction(chain: Chain, b: Bundle): Promise<TransactionCheck> {
  const txHash = b.tx_hash!;
  const fail = (reason: string): TransactionCheck => ({ result: "mismatch", reason, txHash });
  let tx: rpc.Api.GetTransactionResponse;
  try {
    tx = await chain.getTransaction(txHash);
  } catch (e) {
    if (!(e instanceof Unavailable)) throw e;
    return { result: "unavailable", reason: e.message, txHash };
  }

  if (tx.status === rpc.Api.GetTransactionStatus.NOT_FOUND) {
    const window = `ledgers ${tx.oldestLedger}-${tx.latestLedger}`;
    // Only a ledger the RPC covers settles it. Public RPC keeps about 7 days of
    // transactions; an older ledger, or one the RPC hasn't reached yet, can't be confirmed or denied.
    if (b.ledger !== null && b.ledger >= tx.oldestLedger && b.ledger <= tx.latestLedger) {
      return fail(`transaction ${txHash} is not on chain, though the RPC covers ledger ${b.ledger} (${window})`);
    }
    const why =
      b.ledger !== null && b.ledger > tx.latestLedger
        ? `the RPC has only reached ledger ${tx.latestLedger}, before the bundle's ${b.ledger}`
        : `it is not in the RPC's retention window (${window}); RPC keeps about 7 days of transactions`;
    return { result: "unavailable", reason: `transaction ${txHash} was not found: ${why}`, txHash };
  }
  if (tx.status !== rpc.Api.GetTransactionStatus.SUCCESS) return fail(`transaction ${txHash} failed on chain`);

  const ledger = tx.ledger;
  if (b.ledger !== null && b.ledger !== ledger) return fail(`transaction ${txHash} closed in ledger ${ledger}, not ${b.ledger}`);
  const write = versionWrite(tx.envelopeXdr, chain.config);
  if (!write || write.docId !== b.doc_id) {
    return fail(`transaction ${txHash} does not anchor ${b.doc_id} on registry ${chain.config.registry}`);
  }
  if (write.sha256 !== b.sha256) return fail(`transaction ${txHash} anchored SHA-256 ${write.sha256}, not ${b.sha256}`);
  // Every version write returns the document's version after the call.
  const version = tx.returnValue ? scValToNative(tx.returnValue) : undefined;
  if (version !== b.version) return fail(`transaction ${txHash} left ${b.doc_id} at version ${String(version)}, not v${b.version}`);
  return {
    result: "match",
    reason: `transaction ${txHash} (${write.fn}${write.forwarded ? " via the FeeForwarder" : ""}, ledger ${ledger}) anchored SHA-256 ${b.sha256} as v${b.version}`,
    txHash,
    ledger,
    fn: write.fn,
  };
}

/** Has `reviewer` signed a DoqtriSignoff attestation of `version` of `docId`? */
export async function verifyAttestation(
  docId: string,
  version: number,
  reviewer: string,
  options: VerifyOptions = {},
): Promise<AttestationVerification> {
  checkDocId(docId);
  if (!Number.isInteger(version) || version < 1 || version > 0xffffffff) {
    throw new VerifyError("BAD_INPUT", `version must be a whole number from 1, got ${JSON.stringify(version)}`);
  }
  if (typeof reviewer !== "string" || !(StrKey.isValidEd25519PublicKey(reviewer) || StrKey.isValidContract(reviewer))) {
    throw new VerifyError("BAD_INPUT", `reviewer must be a Stellar address (G... or C...), got ${JSON.stringify(reviewer)}`);
  }
  const chain = new Chain(options);
  const out: AttestationVerification = {
    result: "unavailable",
    reasons: [],
    network: chain.config.passphrase,
    signoff: chain.config.signoff,
    docId,
    version,
    reviewer,
    attestation: null,
    reviewerListed: null,
  };
  try {
    // The signoff contract is bound to one registry for good; it must be the trusted one.
    const bound = await chain.readSignoff("registry", {});
    if (!bound.ok) {
      throw new VerifyError("WRONG_CONTRACT", `${chain.config.signoff} refused registry() with contract error #${bound.code}; it is not a DoqtriSignoff`);
    }
    if (bound.value !== chain.config.registry) {
      throw new VerifyError(
        "WRONG_CONTRACT",
        `DoqtriSignoff ${chain.config.signoff} reads registry ${String(bound.value)}, not the trusted ${chain.config.registry}`,
      );
    }
    const r = await chain.readSignoff("get_attestation", { doc_id: docId, version, reviewer });
    if (!r.ok) throw new Unavailable(`get_attestation: unexpected contract error #${r.code}`);
    const a = r.value as {
      version: number;
      reviewer: string;
      note_hash: Uint8Array;
      content_hash?: Uint8Array | null;
      ledger: number;
      timestamp: bigint;
    } | null | undefined;
    if (a) {
      out.attestation = {
        version: a.version,
        reviewer: a.reviewer,
        noteHash: hex(a.note_hash),
        contentHash: a.content_hash ? hex(a.content_hash) : null,
        ledger: a.ledger,
        timestamp: Number(a.timestamp),
      };
      out.result = "match";
      out.reasons = [`${reviewer} attested v${version} of ${docId} in ledger ${a.ledger}`];
      return out;
    }
    const list = await chain.readSignoff("get_reviewers", { doc_id: docId });
    if (!list.ok) throw new Unavailable(`get_reviewers: unexpected contract error #${list.code}`);
    out.reviewerListed = (list.value as { reviewer: string }[]).some((x) => x.reviewer === reviewer);
    out.result = "mismatch";
    out.reasons = [
      out.reviewerListed
        ? `no attestation: ${reviewer} is a reviewer of ${docId} but has not attested v${version}`
        : `no attestation: ${reviewer} has not attested v${version} of ${docId}, and is not on its reviewer list`,
    ];
    return out;
  } catch (e) {
    if (!(e instanceof Unavailable)) throw e;
    out.reasons = [e.message];
    return out;
  }
}
