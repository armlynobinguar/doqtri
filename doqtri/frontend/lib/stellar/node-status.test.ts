import { nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { decodeNodeEntry, nodeLedgerKey } from "@/lib/stellar/node-status";

const REGISTRY = "CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ";
const ref = { docId: "doc-1", nodeId: "h2" };
const keyOf = () => nodeLedgerKey(ref, REGISTRY).contractData().key();

/** A NodeRecord as the contract stores it: a map with symbol keys, its status a one-symbol vector. */
const record = (status: string) =>
  xdr.ScVal.scvMap(
    Object.entries({
      artifact_ref: xdr.ScVal.scvString("https://github.com/a/b/pull/1"),
      status: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(status)]),
      tool: xdr.ScVal.scvString("github"),
      updated_at: nativeToScVal(BigInt(1_797_000_000), { type: "u64" }),
    }).map(([key, val]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val })),
  );

describe("node records from the ledger", () => {
  it("asks for the contract's DataKey::Node", () => {
    expect(scValToNative(keyOf())).toEqual(["Node", "doc-1", "h2"]);
  });

  it("reads one back as the node it is about", () => {
    expect(decodeNodeEntry(keyOf(), record("Verified"))).toEqual({
      ref,
      node: { status: "Verified", tool: "github", artifactRef: "https://github.com/a/b/pull/1", updatedAt: 1_797_000_000 },
    });
  });

  it("ignores anything else", () => {
    expect(decodeNodeEntry(keyOf(), record("Sideways"))).toBeNull();
    expect(decodeNodeEntry(xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Doc"), xdr.ScVal.scvString("doc-1")]), record("Built"))).toBeNull();
    expect(decodeNodeEntry(xdr.ScVal.scvVoid(), xdr.ScVal.scvVoid())).toBeNull();
  });
});
