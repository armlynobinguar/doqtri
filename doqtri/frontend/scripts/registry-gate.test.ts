import { Address, Keypair, nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { checkDocument, checkNode, isContractError } from "./registry-gate.mjs";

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
    expect(isContractError("HostError: Error(Storage, MissingValue)", 2)).toBe(false);
  });
});
