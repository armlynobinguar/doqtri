import type { ChainDocument } from "@/lib/stellar/contract-client";
import type { ChainVersion } from "@/lib/stellar/history";

/**
 * The manifest "Export bundle" on the audit page downloads (WP-4.8, DOQ-64):
 * format doqtri-bundle/v1, defined by packages/stellar-verify (schema.json),
 * whose `doqtri-verify bundle` checks it against Stellar RPC. Every value is a
 * claim the verifier checks; the network and contract ids are the ones this
 * deployment reads, which the verifier compares with the ones it trusts.
 */
export type ExportBundle = {
  format: "doqtri-bundle/v1";
  doc_id: string;
  version: number;
  sha256: string;
  tx_hash: string | null;
  ledger: number | null;
  network_passphrase: string;
  registry_contract_id: string;
  signoff_contract_id: string | null;
};

/**
 * The current version, from the contract. The transaction and ledger come
 * from history only when it numbers that version (`current`) and the write
 * went to this registry, else null: a migrated note's first versions were
 * written to a legacy registry, which the verifier doesn't read. The verifier
 * still checks the current version against the registry.
 */
export function buildExportBundle(
  docId: string,
  doc: Pick<ChainDocument, "version" | "contentHash">,
  current: Pick<ChainVersion, "txHash" | "ledger" | "registry"> | undefined,
  chain: { networkPassphrase: string; registry: string; signoff: string | null },
): ExportBundle {
  const tx = current?.registry === chain.registry ? current : undefined;
  return {
    format: "doqtri-bundle/v1",
    doc_id: docId,
    version: doc.version,
    sha256: doc.contentHash.toLowerCase(),
    tx_hash: tx?.txHash.toLowerCase() ?? null,
    ledger: tx?.ledger ?? null,
    network_passphrase: chain.networkPassphrase,
    registry_contract_id: chain.registry,
    signoff_contract_id: chain.signoff,
  };
}

/** `<docId>-v<N>.doqtri-bundle.json` */
export function exportBundleFilename(bundle: Pick<ExportBundle, "doc_id" | "version">): string {
  return `${bundle.doc_id}-v${bundle.version}.doqtri-bundle.json`;
}
