// Passkey smart wallets Doqtri depends on: where their addresses come from and how one is recognised. Pure: no network.
import { Address, StrKey } from "@stellar/stellar-sdk";
import { SMART_ACCOUNT_WASM_HASH } from "./targets.mjs";

/**
 * Every contract (`C…`) address inside a stored value: registry documents'
 * owners, workspace owners and members, reviewers and attestation signers,
 * template creators. Walks vectors, maps (keys and values) and addresses.
 */
export function contractAddressesIn(scVal, found = new Set()) {
  if (!scVal) return found;
  switch (scVal.switch().name) {
    case "scvAddress": {
      const address = Address.fromScAddress(scVal.address()).toString();
      if (address.startsWith("C")) found.add(address);
      break;
    }
    case "scvVec":
      for (const item of scVal.vec() ?? []) contractAddressesIn(item, found);
      break;
    case "scvMap":
      for (const entry of scVal.map() ?? []) {
        contractAddressesIn(entry.key(), found);
        contractAddressesIn(entry.val(), found);
      }
      break;
    default:
  }
  return found;
}

/**
 * Wallet candidates from what a run has read: contract addresses in the keys
 * and values of entries whose contract is one of `sourceIds` (the registry,
 * signoff and market). The contracts being kept are not candidates.
 */
export function walletCandidates(entries, reads, sourceIds, exclude = new Set()) {
  const found = new Set();
  for (const { id, key, contract } of entries) {
    if (!sourceIds.has(contract) || key.switch().name !== "contractData") continue;
    contractAddressesIn(key.contractData().key(), found);
    const entry = reads.get(id)?.entry;
    if (entry) contractAddressesIn(entry.contractData().val(), found);
  }
  for (const x of exclude) found.delete(x);
  return [...found].sort();
}

/** Whether a contract instance entry runs the canonical smart-account wasm. */
export function isSmartAccount(instanceEntry, wasmHash = SMART_ACCOUNT_WASM_HASH) {
  try {
    const exec = instanceEntry?.contractData().val().instance().executable();
    return exec?.switch().name === "contractExecutableWasm" && Buffer.from(exec.wasmHash()).toString("hex") === wasmHash;
  } catch {
    return false;
  }
}

/**
 * Wallet addresses from a `--wallets` file or the app: one `C…` per line,
 * blank lines and `#` comments skipped. Throws on anything else.
 */
export function parseWalletList(text) {
  const out = [];
  for (const raw of text.split("\n")) {
    const line = raw.replace(/#.*/, "").trim();
    if (!line) continue;
    if (!StrKey.isValidContract(line)) throw new Error(`not a wallet contract address: ${line}`);
    out.push(line);
  }
  return [...new Set(out)];
}
