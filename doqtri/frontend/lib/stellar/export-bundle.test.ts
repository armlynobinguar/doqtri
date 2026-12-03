import { describe, expect, it } from "vitest";
import { buildExportBundle, exportBundleFilename } from "@/lib/stellar/export-bundle";
// The format's own validator (packages/stellar-verify, DOQ-64).
import { validateBundle } from "../../../../packages/stellar-verify/src/bundle";

const CHAIN = {
  networkPassphrase: "Test SDF Network ; September 2015",
  registry: "CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ",
  signoff: "CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD",
};
const DOC_ID = "7f290b08-f512-46bc-80b7-46644fe8a23d";
const DOC = { version: 2, contentHash: "b770a8c46c6ab2ac2e901435aa612ae6347e778aad696d475ff1197d429ff104" };
const CURRENT = {
  txHash: "25bf1b3470d6f489cd256bab7c98745e244fa0d0cc0764ae3923f404fe8275b6",
  ledger: 6050639,
  registry: CHAIN.registry,
};

describe("export bundle", () => {
  it("is a valid doqtri-bundle/v1 for the current version", () => {
    const bundle = buildExportBundle(DOC_ID, DOC, CURRENT, CHAIN);
    expect(validateBundle({ ...bundle, exported_at: new Date().toISOString() })).toEqual({ ok: true, bundle: expect.anything() });
    expect(bundle).toEqual({
      format: "doqtri-bundle/v1",
      doc_id: DOC_ID,
      version: 2,
      sha256: DOC.contentHash,
      tx_hash: CURRENT.txHash,
      ledger: 6050639,
      network_passphrase: CHAIN.networkPassphrase,
      registry_contract_id: CHAIN.registry,
      signoff_contract_id: CHAIN.signoff,
    });
    expect(exportBundleFilename(bundle)).toBe(`${DOC_ID}-v2.doqtri-bundle.json`);
  });

  it("leaves the transaction out when history did not number the version, and stays valid", () => {
    const noHistory = buildExportBundle(DOC_ID, DOC, undefined, { ...CHAIN, signoff: null });
    expect([noHistory.tx_hash, noHistory.ledger, noHistory.signoff_contract_id]).toEqual([null, null, null]);
    expect(validateBundle(noHistory).ok).toBe(true);
    const noLedger = buildExportBundle(DOC_ID, DOC, { txHash: CURRENT.txHash, registry: CHAIN.registry }, CHAIN);
    expect(noLedger.ledger).toBeNull();
    expect(validateBundle(noLedger).ok).toBe(true);
  });

  it("leaves out a transaction written to a legacy registry (a migrated note)", () => {
    const legacy = { ...CURRENT, registry: "CCB5DFZRFFDCIBV5H5KWO6UCVN4ZXIPUSXONMBA6HVF433SPO7YEWMSB" };
    const bundle = buildExportBundle(DOC_ID, DOC, legacy, CHAIN);
    expect([bundle.tx_hash, bundle.ledger]).toEqual([null, null]);
    expect(buildExportBundle(DOC_ID, DOC, { txHash: CURRENT.txHash, ledger: 1 }, CHAIN).tx_hash).toBeNull();
  });
});
