// Ledger keys the keeper reads and extends. Pure: no network.
import { Address, scValToNative, xdr } from "@stellar/stellar-sdk";

/** DoqtriRegistry on testnet (registry v2, migrated 2026-10-19). */
export const REGISTRY_TESTNET = "CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ";

const durabilityOf = { persistent: xdr.ContractDataDurability.persistent(), temporary: xdr.ContractDataDurability.temporary() };

export function contractDataKey(contractId, scKey, durability = "persistent") {
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(contractId).toScAddress(),
      key: scKey,
      durability: durabilityOf[durability],
    }),
  );
}

/** The contract instance entry; instance storage (Admin, Revoker) lives inside it. */
export function instanceKey(contractId) {
  return contractDataKey(contractId, xdr.ScVal.scvLedgerKeyContractInstance());
}

/** The WASM code entry a contract instance runs. */
export function codeKey(wasmHash) {
  return xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(wasmHash) }));
}

/**
 * A `#[contracttype]` enum variant key: `ScVec[Symbol(variant), ...fields]`.
 * Every DoqtriRegistry key field is a soroban `String`.
 */
export function variantKey(contractId, variant, ...fields) {
  return contractDataKey(
    contractId,
    xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(variant), ...fields.map((f) => xdr.ScVal.scvString(f))]),
  );
}

/**
 * A variant key whose fields are already ScVals, for keys with a non-String
 * field (a `u32` version, an `Address`).
 */
export function typedVariantKey(contractId, variant, ...fields) {
  return contractDataKey(contractId, xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(variant), ...fields]));
}

/** DoqtriRegistry's persistent keys (contract/src/lib.rs `DataKey`). */
export const registry = {
  doc: (contractId, docId) => variantKey(contractId, "Doc", docId),
  node: (contractId, docId, nodeId) => variantKey(contractId, "Node", docId, nodeId),
  workspace: (contractId, workspaceId) => variantKey(contractId, "Workspace", workspaceId),
  docWorkspace: (contractId, docId) => variantKey(contractId, "DocWorkspace", docId),
};

/**
 * DoqtriSignoff's persistent keys (signoff/src/lib.rs `DataKey`):
 * `Reviewers(doc_id)` and `Attestations(doc_id, version: u32)`. Its only
 * instance value, `Registry`, lives in the instance entry.
 */
export const signoff = {
  reviewers: (contractId, docId) => variantKey(contractId, "Reviewers", docId),
  attestations: (contractId, docId, version) =>
    typedVariantKey(contractId, "Attestations", xdr.ScVal.scvString(docId), xdr.ScVal.scvU32(Number(version))),
};

const LINE_KINDS = {
  doc: [1, registry.doc],
  node: [2, registry.node],
  workspace: [1, registry.workspace],
  docws: [1, registry.docWorkspace],
};

/**
 * One line of a keys file, for `contractId`:
 *   <doc_id>                 a bare token is a document id
 *   doc <doc_id>
 *   node <doc_id> <node_id>
 *   workspace <workspace_id>
 *   docws <doc_id>
 *   xdr:<base64 LedgerKey>   any entry of any contract, as is
 * Fields are split on tabs when the line has one, else on whitespace.
 * Blank lines and `#` comments give null. Throws on a malformed line.
 */
export function parseKeyLine(line, contractId) {
  const text = line.trim();
  if (!text || text.startsWith("#")) return null;
  if (text.startsWith("xdr:")) return xdr.LedgerKey.fromXDR(text.slice(4), "base64");
  const parts = text.split(text.includes("\t") ? "\t" : /\s+/).map((p) => p.trim()).filter(Boolean);
  if (parts.length === 1) return registry.doc(contractId, parts[0]);
  const kind = LINE_KINDS[parts[0]];
  if (!kind || parts.length !== kind[0] + 1) throw new Error(`cannot read key line: ${text}`);
  return kind[1](contractId, ...parts.slice(1));
}

/** Stable identity of a key, for de-duplication and JSON output. */
export const keyId = (key) => key.toXDR("base64");

export function contractOf(key) {
  return key.switch().name === "contractData" ? Address.fromScAddress(key.contractData().contract()).toString() : null;
}

export function durabilityName(key) {
  if (key.switch().name === "contractCode") return "persistent";
  return key.contractData().durability().name;
}

/** A short human label: `instance`, `code <hash>`, `Doc(id)`, `Node(doc, node)`... */
export function describeKey(key) {
  if (key.switch().name === "contractCode") return `code ${key.contractCode().hash().toString("hex").slice(0, 16)}…`;
  const sc = key.contractData().key();
  if (sc.switch().name === "scvLedgerKeyContractInstance") return "instance";
  try {
    const v = scValToNative(sc);
    if (Array.isArray(v) && typeof v[0] === "string") return `${v[0]}(${v.slice(1).map(String).join(", ")})`;
    return String(v);
  } catch {
    return sc.toXDR("base64");
  }
}

/** A variant key's parts, e.g. `["Doc", id]`; null for the instance, code and non-vec keys. */
export function variantParts(key) {
  if (key.switch().name !== "contractData") return null;
  const sc = key.contractData().key();
  if (sc.switch().name !== "scvVec") return null;
  try {
    const v = scValToNative(sc);
    return Array.isArray(v) && typeof v[0] === "string" ? v : null;
  } catch {
    return null;
  }
}
