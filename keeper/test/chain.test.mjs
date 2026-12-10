// sendFootprintTx and collect against stand-in RPC servers: no network.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Account, Address, Keypair, Networks, SorobanDataBuilder, StrKey, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { collect, sendFootprintTx } from "../src/chain.mjs";
import { REGISTRY_TESTNET, codeKey, contractDataKey, instanceKey, keyId, market, registry, signoff } from "../src/keys.mjs";
import { SMART_ACCOUNT_WASM_HASH } from "../src/targets.mjs";
import { dataEntry, instanceEntry } from "./helpers.mjs";

const footprintOf = (tx) => tx.toEnvelope().v1().tx().ext().sorobanData().resources().footprint();
const okSim = (tx) => ({
  _parsed: true,
  id: "1",
  latestLedger: 1,
  events: [],
  minResourceFee: "5000",
  transactionData: new SorobanDataBuilder(tx.toEnvelope().v1().tx().ext().sorobanData()).setResourceFee(5000),
});

function stub({ sim, send = { status: "PENDING", hash: "abc" }, poll = { status: "SUCCESS" } } = {}) {
  const calls = { getAccount: 0, simulated: [], sent: [], poll: 0 };
  const server = {
    getAccount: async (pk) => {
      calls.getAccount += 1;
      return new Account(pk, "100");
    },
    simulateTransaction: async (tx) => {
      calls.simulated.push(tx);
      return sim ?? okSim(tx);
    },
    sendTransaction: async (tx) => {
      calls.sent.push(tx);
      return send;
    },
    pollTransaction: async () => {
      calls.poll += 1;
      return poll;
    },
  };
  return { server, calls };
}

const keys = [registry.doc(REGISTRY_TESTNET, "d1"), registry.node(REGISTRY_TESTNET, "d1", "n1")];
const base = { keys, extendTo: 1_555_200, passphrase: Networks.TESTNET };
const ids = (list) => list.map((k) => k.toXDR("base64")).sort();

describe("sendFootprintTx", () => {
  it("dry run simulates only: no account load, no signature, no send", async () => {
    const { server, calls } = stub();
    const res = await sendFootprintTx(server, { ...base, kind: "extend", dryRun: true });
    expect(res).toEqual({ ok: true, fee: 5000 });
    expect(calls.getAccount).toBe(0);
    expect(calls.sent).toHaveLength(0);
    expect(calls.simulated[0].signatures).toHaveLength(0);
    expect(ids(footprintOf(calls.simulated[0]).readOnly())).toEqual(ids(keys));
    expect(calls.simulated[0].operations[0].type).toBe("extendFootprintTtl");
  });

  it("restore puts the keys in the read-write footprint, signs and sends", async () => {
    const { server, calls } = stub();
    const signer = Keypair.random();
    const res = await sendFootprintTx(server, { ...base, kind: "restore", signer });
    expect(res).toMatchObject({ ok: true, hash: "abc" });
    const fp = footprintOf(calls.sent[0]);
    expect(ids(fp.readWrite())).toEqual(ids(keys));
    expect(fp.readOnly()).toHaveLength(0);
    expect(calls.sent[0].operations[0].type).toBe("restoreFootprint");
    expect(calls.sent[0].signatures).toHaveLength(1);
  });

  it("reports simulation, send and transaction failures without throwing", async () => {
    const signer = Keypair.random();
    expect(await sendFootprintTx(stub({ sim: { error: "boom" } }).server, { ...base, kind: "extend", signer })).toEqual({
      ok: false,
      error: "simulation failed: boom",
    });
    expect(await sendFootprintTx(stub({ send: { status: "ERROR", hash: "h" } }).server, { ...base, kind: "extend", signer })).toMatchObject({
      ok: false,
      hash: "h",
      error: "send ERROR",
    });
    expect(await sendFootprintTx(stub({ poll: { status: "FAILED" } }).server, { ...base, kind: "extend", signer })).toMatchObject({
      ok: false,
      hash: "abc",
      error: "transaction FAILED",
    });
  });

  it("reports a transaction still pending after polling as unconfirmed", async () => {
    const res = await sendFootprintTx(stub({ poll: { status: "NOT_FOUND" } }).server, { ...base, kind: "extend", signer: Keypair.random(), pollAttempts: 1 });
    expect(res).toMatchObject({ ok: false, unconfirmed: true, hash: "abc", error: "unconfirmed, check abc" });
  });

  it("aborts unsent when the fee cap says no", async () => {
    const { server, calls } = stub();
    let asked;
    const res = await sendFootprintTx(server, { ...base, kind: "extend", signer: Keypair.random(), canSpend: (fee) => ((asked = fee), false) });
    expect(res).toMatchObject({ ok: false, aborted: true });
    expect(asked).toBeGreaterThanOrEqual(5000);
    expect(calls.sent).toHaveLength(0);
  });
});

describe("collect", () => {
  const C = REGISTRY_TESTNET;
  const hash = Buffer.alloc(32, 7);
  const data = (key, val) =>
    xdr.LedgerEntryData.contractData(
      new xdr.ContractDataEntry({
        ext: new xdr.ExtensionPoint(0),
        contract: key.contractData().contract(),
        key: key.contractData().key(),
        durability: key.contractData().durability(),
        val,
      }),
    );
  const instance = xdr.ScVal.scvContractInstance(
    new xdr.ScContractInstance({ executable: xdr.ContractExecutable.contractExecutableWasm(hash), storage: null }),
  );
  const ledger = new Map(
    [
      [instanceKey(C), instance],
      [codeKey(hash), null],
      [registry.doc(C, "d1"), nativeToScVal({ node_count: 2 })],
      [registry.doc(C, "d2"), nativeToScVal({ node_count: 1 })],
      [registry.docWorkspace(C, "d1"), nativeToScVal("ws-1")],
      [registry.workspace(C, "ws-1"), nativeToScVal({ created_at: 1 })],
      [registry.node(C, "d1", "n1"), nativeToScVal({ status: 1 })],
    ].map(([k, v]) => [keyId(k), { key: k, val: v && data(k, v), liveUntilLedgerSeq: 900 }]),
  );
  const server = {
    getLatestLedger: async () => ({ sequence: 500 }),
    getLedgerEntries: async (...asked) => ({ latestLedger: 500, entries: asked.map((k) => ledger.get(keyId(k))).filter(Boolean) }),
  };

  it("adds instance and code, probes DocWorkspace, follows it to the Workspace, drops empty probes", async () => {
    const out = await collect(server, {
      contracts: [{ id: C, provider: "registry" }],
      extraKeys: [registry.doc(C, "d1"), registry.doc(C, "d2"), registry.node(C, "d1", "n1")],
      expertUrl: null,
      useEvents: false,
    });
    expect(out.entries.map((e) => e.label).sort()).toEqual(
      ["instance", `code ${"07".repeat(8)}…`, "Doc(d1)", "Doc(d2)", "Node(d1, n1)", "DocWorkspace(d1)", "Workspace(ws-1)"].sort(),
    );
    expect(out.latestLedger).toBe(500);
    expect(out.coverage[C]).toEqual({ documents: 2, nodeCountOnChain: 3, nodeKeysKnown: 1 });
    expect(out.reads.get(keyId(registry.workspace(C, "ws-1"))).liveUntil).toBe(900);
  });
});

describe("collect: signoff, market and wallets", () => {
  const R = REGISTRY_TESTNET;
  const S = "CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD";
  const M = "CA6YPRXQ2IFGACBFLKWEFETGLZ2C5R7DG5TTBKTTP4AVYOF3HFOSBCC2";
  const registryWasm = "07".repeat(32);
  const ownerWallet = StrKey.encodeContract(Buffer.alloc(32, 1));
  const reviewerWallet = StrKey.encodeContract(Buffer.alloc(32, 2));
  const notAWallet = StrKey.encodeContract(Buffer.alloc(32, 3));
  const listedWallet = StrKey.encodeContract(Buffer.alloc(32, 4));
  const addr = (a) => new Address(a).toScVal();
  const docVal = (owner, version) =>
    xdr.ScVal.scvMap([
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("node_count"), val: xdr.ScVal.scvU32(0) }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("owner"), val: addr(owner) }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("version"), val: xdr.ScVal.scvU32(version) }),
    ]);
  const entries = [
    [instanceKey(R), instanceEntry(R, registryWasm)],
    [instanceKey(S), instanceEntry(S, registryWasm)],
    [instanceKey(M), instanceEntry(M, registryWasm)],
    [codeKey(Buffer.from(registryWasm, "hex")), null],
    [registry.doc(R, "d1"), (k) => dataEntry(k, docVal(ownerWallet, 2))],
    [signoff.reviewers(S, "d1"), (k) => dataEntry(k, xdr.ScVal.scvVec([addr(reviewerWallet)]))],
    [signoff.attestations(S, "d1", 2), (k) => dataEntry(k, xdr.ScVal.scvVec([]))],
    [market.template(M, "t1"), (k) => dataEntry(k, xdr.ScVal.scvVec([addr(notAWallet)]))],
    [instanceKey(ownerWallet), instanceEntry(ownerWallet, SMART_ACCOUNT_WASM_HASH)],
    [instanceKey(reviewerWallet), instanceEntry(reviewerWallet, SMART_ACCOUNT_WASM_HASH)],
    [instanceKey(listedWallet), instanceEntry(listedWallet, SMART_ACCOUNT_WASM_HASH)],
    [instanceKey(notAWallet), instanceEntry(notAWallet, "aa".repeat(32))],
    [codeKey(Buffer.from(SMART_ACCOUNT_WASM_HASH, "hex")), null],
  ];
  const ledger = new Map(
    entries.map(([k, v]) => [keyId(k), { key: k, val: typeof v === "function" ? v(k) : v, liveUntilLedgerSeq: 900 }]),
  );
  const asked = [];
  const server = {
    getLatestLedger: async () => ({ sequence: 500 }),
    getEvents: async (req) => {
      const topic = req.filters[0].topics[0][0];
      if (topic !== xdr.ScVal.scvSymbol("market").toXDR("base64")) return { cursor: "c", events: [] };
      return { cursor: "c", events: [{ topic: [xdr.ScVal.scvSymbol("market"), xdr.ScVal.scvSymbol("listed")], value: nativeToScVal(["t1", 1]) }] };
    },
    getLedgerEntries: async (...keys) => {
      asked.push(...keys.map(keyId));
      return { latestLedger: 500, entries: keys.map((k) => ledger.get(keyId(k))).filter(Boolean) };
    },
  };
  const contracts = [
    { id: R, provider: "registry", role: "registry" },
    { id: S, provider: "signoff", role: "signoff" },
    { id: M, provider: "market", role: "market" },
  ];

  it("probes Reviewers and every version's Attestations, keeps what exists", async () => {
    const out = await collect(server, { contracts, extraKeys: [registry.doc(R, "d1")], expertUrl: null });
    const labels = out.entries.filter((e) => e.contract === S).map((e) => e.label).sort();
    expect(labels).toEqual(["Attestations(d1, 2)", "Reviewers(d1)", "instance"]);
    expect(asked).toContain(keyId(signoff.attestations(S, "d1", 1)));
    expect(out.entries.find((e) => e.label === "Reviewers(d1)").role).toBe("signoff");
  });

  it("finds templates in market events", async () => {
    const out = await collect(server, { contracts, expertUrl: null });
    expect(out.entries.filter((e) => e.contract === M).map((e) => e.label).sort()).toEqual(["Template(t1)", "instance"]);
  });

  it("keeps owner and reviewer wallets and listed ones with their code, drops other contracts", async () => {
    const out = await collect(server, { contracts, extraKeys: [registry.doc(R, "d1")], wallets: [listedWallet], expertUrl: null });
    expect(out.wallets.found).toEqual([ownerWallet, reviewerWallet, listedWallet].sort());
    expect(out.wallets.candidates).toBe(4);
    const walletRows = out.entries.filter((e) => e.role === "wallet");
    expect(walletRows.map((e) => e.contract).sort()).toEqual([null, ownerWallet, reviewerWallet, listedWallet].sort());
    expect(walletRows.find((e) => e.contract === null).label).toMatch(/^code 1b5f4534/);
    expect(out.entries.some((e) => e.contract === notAWallet)).toBe(false);
  });

  it("keeps a shared contract's listed entries only where they name a Doqtri wallet", async () => {
    const P = "CB3FATQKCIRIQOCYRUPCQ2KREQ7T4RPKS7EAEOZWPEPUKWEDRVROBCEG";
    const stranger = StrKey.encodeContract(Buffer.alloc(32, 9));
    const mineKey = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Rule"), addr(ownerWallet), xdr.ScVal.scvU32(0)]);
    const theirsKey = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Rule"), addr(stranger), xdr.ScVal.scvU32(0)]);
    const mine = contractDataKey(P, mineKey);
    ledger.set(keyId(instanceKey(P)), { key: instanceKey(P), val: instanceEntry(P, registryWasm), liveUntilLedgerSeq: 900 });
    ledger.set(keyId(mine), { key: mine, val: dataEntry(mine, xdr.ScVal.scvU32(1)), liveUntilLedgerSeq: 900 });
    const listing = (contract) =>
      contract === P ? [mineKey, theirsKey].map((k) => ({ key: k.toXDR("base64"), durability: "persistent" })) : [];
    const fetchImpl = async (url) => ({ ok: true, json: async () => ({ _embedded: { records: listing(url.split("/contract-data/")[1].split("?")[0]) }, _links: {} }) });
    const logs = [];
    const out = await collect(server, {
      contracts: [...contracts, { id: P, provider: "shared", role: "threshold-policy" }],
      extraKeys: [registry.doc(R, "d1")],
      expertUrl: "https://expert.example",
      fetchImpl,
      log: (m) => logs.push(m),
    });
    const policy = out.entries.filter((e) => e.contract === P).map((e) => e.label).sort();
    expect(policy).toEqual([`Rule(${ownerWallet}, 0)`, "instance"]);
    expect(logs).toContain("shared contracts: 1 of 2 listed entries name a Doqtri wallet");
  });

  it("finds no wallets when wallet discovery is off and none are listed", async () => {
    const out = await collect(server, { contracts, extraKeys: [registry.doc(R, "d1")], walletDiscovery: false, expertUrl: null });
    expect(out.wallets).toEqual({ candidates: 0, found: [] });
  });
});

describe("CLI", () => {
  it("refuses the public network without --allow-mainnet (exit 2, no network)", () => {
    const bin = fileURLToPath(new URL("../bin/doqtri-keeper.mjs", import.meta.url));
    const res = spawnSync(process.execPath, [bin, "inspect", "--network-passphrase", Networks.PUBLIC], { encoding: "utf8" });
    expect(res.status).toBe(2);
    expect(res.stderr).toMatch(/--allow-mainnet/);
  });
});
