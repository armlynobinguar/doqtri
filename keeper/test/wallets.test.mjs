// Wallet discovery and recognition: no network.
import { Address, Keypair, StrKey, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { REGISTRY_TESTNET, keyId, market, registry, signoff } from "../src/keys.mjs";
import { dataEntry, instanceEntry } from "./helpers.mjs";
import { SMART_ACCOUNT_WASM_HASH } from "../src/targets.mjs";
import { contractAddressesIn, isSmartAccount, parseWalletList, walletCandidates } from "../src/wallets.mjs";

const SIGNOFF = "CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD";
const MARKET = "CA6YPRXQ2IFGACBFLKWEFETGLZ2C5R7DG5TTBKTTP4AVYOF3HFOSBCC2";
const wallet = () => StrKey.encodeContract(Keypair.random().rawPublicKey());
const addr = (a) => new Address(a).toScVal();
const row = (key) => ({ id: keyId(key), key, contract: Address.fromScAddress(key.contractData().contract()).toString() });

describe("contractAddressesIn", () => {
  it("finds C addresses in vectors and map keys and values, not G addresses", () => {
    const [w1, w2, w3] = [wallet(), wallet(), wallet()];
    const g = Keypair.random().publicKey();
    const val = xdr.ScVal.scvMap([
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("owner"), val: addr(w1) }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("members"), val: xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: addr(w2), val: nativeToScVal(1) })]) }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("list"), val: xdr.ScVal.scvVec([addr(g), addr(w3)]) }),
    ]);
    expect([...contractAddressesIn(val)].sort()).toEqual([w1, w2, w3].sort());
  });
});

describe("walletCandidates", () => {
  it("reads registry, signoff and market entries, keys included, and skips kept contracts", () => {
    const [owner, reviewer, buyer] = [wallet(), wallet(), wallet()];
    const doc = registry.doc(REGISTRY_TESTNET, "d1");
    const reviewers = signoff.reviewers(SIGNOFF, "d1");
    const purchase = market.purchase(MARKET, "t1", buyer);
    const reads = new Map([
      [keyId(doc), { entry: dataEntry(doc, xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("owner"), val: addr(owner) })])) }],
      [keyId(reviewers), { entry: dataEntry(reviewers, xdr.ScVal.scvVec([addr(reviewer), addr(MARKET)])) }],
    ]);
    const sources = new Set([REGISTRY_TESTNET, SIGNOFF, MARKET]);
    const found = walletCandidates([row(doc), row(reviewers), row(purchase)], reads, sources, sources);
    expect(found).toEqual([owner, reviewer, buyer].sort());
  });

  it("ignores entries of other contracts", () => {
    const other = wallet();
    const k = registry.doc(other, "d1");
    const reads = new Map([[keyId(k), { entry: dataEntry(k, addr(wallet())) }]]);
    expect(walletCandidates([row(k)], reads, new Set([REGISTRY_TESTNET]))).toEqual([]);
  });
});

describe("isSmartAccount", () => {
  it("is true only for an instance of the canonical smart-account wasm", () => {
    const w = wallet();
    expect(isSmartAccount(instanceEntry(w, SMART_ACCOUNT_WASM_HASH))).toBe(true);
    expect(isSmartAccount(instanceEntry(w, "00".repeat(32)))).toBe(false);
    expect(isSmartAccount(undefined)).toBe(false);
  });
});

describe("parseWalletList", () => {
  it("reads one address per line with comments, de-duplicated", () => {
    const w = wallet();
    expect(parseWalletList(`# wallets\n${w}\n\n${w}  # again\n`)).toEqual([w]);
  });

  it("refuses an account address", () => {
    expect(() => parseWalletList(Keypair.random().publicKey())).toThrow(/not a wallet contract/);
  });
});
