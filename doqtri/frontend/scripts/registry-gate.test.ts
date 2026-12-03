import { Address, Keypair, nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { checkDocument, checkNode, isAddress, isContractError, wasmHashOf } from "./registry-gate.mjs";

const owner = Keypair.random().publicKey();
const sym = (s: string) => xdr.ScVal.scvSymbol(s);
const entry = (key: string, val: xdr.ScVal) => new xdr.ScMapEntry({ key: sym(key), val });

/** A `Document` as the contract returns it, decoded the way the gate decodes it. */
function decodedDocument(hash = Buffer.alloc(32, 7)) {
  return scValToNative(
    xdr.ScVal.scvMap([
      entry("content_hash", xdr.ScVal.scvBytes(hash)),
      entry("node_count", nativeToScVal(1, { type: "u32" })),
      entry("owner", new Address(owner).toScVal()),
      entry("updated_at", nativeToScVal(1792377797, { type: "u64" })),
      entry("version", nativeToScVal(2, { type: "u32" })),
    ]),
  );
}

describe("registry gate checks", () => {
  it("passes a decoded Document", () => {
    expect(checkDocument(decodedDocument()).filter((c) => !c.ok)).toEqual([]);
  });

  it("fails a short content hash and a missing owner", () => {
    const failed = checkDocument({ ...decodedDocument(Buffer.alloc(31)), owner: undefined }).filter((c) => !c.ok);
    expect(failed.map((c) => c.name)).toEqual(["document.owner is a G…/C… address", "document.content_hash is 32 bytes"]);
  });

  it("fails a version of 0 or a version that is not a plain number", () => {
    const failedFor = (version: unknown) =>
      checkDocument({ ...decodedDocument(), version }).filter((c) => !c.ok).map((c) => c.name);
    expect(failedFor(0)).toEqual(["document.version >= 1"]);
    expect(failedFor(BigInt(2))).toEqual(["document.version >= 1"]);
  });

  it("fails an owner of the wrong type or format", () => {
    for (const bad of [42, "GABC", owner.toLowerCase(), Buffer.alloc(32)]) {
      expect(checkDocument({ ...decodedDocument(), owner: bad }).find((c) => !c.ok)?.name).toBe(
        "document.owner is a G…/C… address",
      );
    }
  });

  it("accepts G… and C… addresses only", () => {
    expect(isAddress(owner)).toBe(true);
    expect(isAddress("CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ")).toBe(true);
    expect(isAddress(Keypair.random().secret())).toBe(false);
    expect(isAddress(owner.slice(0, -1))).toBe(false);
    expect(isAddress(undefined)).toBe(false);
  });

  it("passes a decoded NodeRecord, whose status is a one-element tuple", () => {
    const node = scValToNative(
      xdr.ScVal.scvMap([
        entry("artifact_ref", nativeToScVal("v2", { type: "string" })),
        entry("status", xdr.ScVal.scvVec([sym("Verified")])),
        entry("tool", nativeToScVal("doqtri-done", { type: "string" })),
        entry("updated_at", nativeToScVal(1792377797, { type: "u64" })),
      ]),
    );
    expect(checkNode(node).filter((c) => !c.ok)).toEqual([]);
    expect(checkNode({ ...node, status: ["Shipped"] }).find((c) => !c.ok)?.name).toBe("node.status is a NodeStatus");
  });

  it("matches only the named contract error code", () => {
    expect(isContractError("HostError: Error(Contract, #2)\n...", 2)).toBe(true);
    expect(isContractError("HostError: Error(Contract, #3)", 2)).toBe(false);
    expect(isContractError("HostError: Error(Contract, #12)", 2)).toBe(false);
    expect(isContractError("HostError: Error(Contract, #20)", 2)).toBe(false);
    expect(isContractError("HostError: Error(Storage, MissingValue)", 2)).toBe(false);
  });

  it("reads the WASM hash of a contract executable", () => {
    const hash = Buffer.alloc(32, 0xab);
    expect(wasmHashOf(xdr.ContractExecutable.contractExecutableWasm(hash))).toBe("ab".repeat(32));
    expect(wasmHashOf(xdr.ContractExecutable.contractExecutableStellarAsset())).toBeNull();
  });
});
