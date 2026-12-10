// Ledger entries for stand-in RPC answers. Not a test file.
import { xdr } from "@stellar/stellar-sdk";
import { instanceKey } from "../src/keys.mjs";

/** The ContractData entry a getLedgerEntries answer holds for `key`, with value `val`. */
export const dataEntry = (key, val) =>
  xdr.LedgerEntryData.contractData(
    new xdr.ContractDataEntry({
      ext: new xdr.ExtensionPoint(0),
      contract: key.contractData().contract(),
      key: key.contractData().key(),
      durability: key.contractData().durability(),
      val,
    }),
  );

/** A contract instance entry running the wasm `wasmHashHex`. */
export const instanceEntry = (contractId, wasmHashHex) =>
  dataEntry(
    instanceKey(contractId),
    xdr.ScVal.scvContractInstance(
      new xdr.ScContractInstance({
        executable: xdr.ContractExecutable.contractExecutableWasm(Buffer.from(wasmHashHex, "hex")),
        storage: null,
      }),
    ),
  );
