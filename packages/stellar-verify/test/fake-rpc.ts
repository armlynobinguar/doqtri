// A fake Soroban RPC over real HTTP JSON-RPC, so the library and the CLI run
// the SDK's own request and response parsing. Contract reads are answered from
// in-memory state; getTransaction serves real testnet answers saved in
// test/fixtures (2026-12-03):
//   tx-d909566c.json  register_document of doq64-verify-202612031656
//                     (fixtures/doq64-fixture.md), signed by its owner. Returns 1.
//   tx-25bf1b34.json  update_document of staging note 7f290b08-…-46644fe8a23d
//                     through the FeeForwarder. Returns 2.

import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Address, TransactionBuilder, nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";

import { NETWORKS } from "../src/chain.ts";

export const TESTNET = NETWORKS.testnet!;

const EMPTY_TX_DATA = new xdr.SorobanTransactionData({
  ext: new xdr.SorobanTransactionDataExt(0),
  resources: new xdr.SorobanResources({
    footprint: new xdr.LedgerFootprint({ readOnly: [], readWrite: [] }),
    instructions: 0,
    diskReadBytes: 0,
    writeBytes: 0,
  }),
  resourceFee: xdr.Int64.fromString("0"),
}).toXDR("base64");

export function fixture(name: string): Record<string, unknown> {
  return JSON.parse(readFileSync(new URL(`fixtures/${name}`, import.meta.url), "utf8"));
}

export interface Doc {
  version: number;
  sha256: string;
  owner: string;
}

export interface Attestation {
  version: number;
  reviewer: string;
  noteHash: string;
  contentHash: string | null;
  ledger: number;
}

const struct = (fields: Record<string, xdr.ScVal>) =>
  xdr.ScVal.scvMap(
    Object.keys(fields)
      .sort()
      .map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: fields[k]! })),
  );
const bytes = (hex: string) => xdr.ScVal.scvBytes(Buffer.from(hex, "hex"));
const u32 = (n: number) => nativeToScVal(n, { type: "u32" });
const u64 = (n: number) => nativeToScVal(n, { type: "u64" });
const addr = (a: string) => new Address(a).toScVal();

export class FakeRpc {
  passphrase = TESTNET.passphrase;
  docs = new Map<string, Doc>();
  /** doc ids whose entry is archived: reads ask for a restore. */
  archived = new Set<string>();
  reviewers = new Map<string, string[]>();
  attestations: (Attestation & { docId: string })[] = [];
  signoffRegistry = TESTNET.registry;
  /** When set, registry() fails with this contract error, as a contract that isn't DoqtriSignoff might. */
  signoffRegistryError: number | null = null;
  transactions = new Map<string, Record<string, unknown>>();
  oldestLedger = 6_000_000;
  latestLedger = 6_120_000;

  addTransaction(name: string, overrides: Record<string, unknown> = {}): string {
    const raw = { ...fixture(name), ...overrides };
    this.transactions.set(raw.txHash as string, raw);
    return raw.txHash as string;
  }

  private simulate(params: { transaction: string }): unknown {
    const tx = TransactionBuilder.fromXDR(params.transaction, this.passphrase);
    const op = (tx as { operations: { func: xdr.HostFunction }[] }).operations[0]!;
    const call = op.func.invokeContract();
    const contract = Address.fromScAddress(call.contractAddress()).toString();
    const fn = call.functionName().toString();
    const args = call.args().map((a) => scValToNative(a));
    const ok = (v: xdr.ScVal) => ({
      latestLedger: this.latestLedger,
      minResourceFee: "0",
      transactionData: EMPTY_TX_DATA,
      results: [{ auth: [], xdr: v.toXDR("base64") }],
    });
    const contractError = (n: number) => ({
      latestLedger: this.latestLedger,
      error: `HostError: Error(Contract, #${n})\n\nEvent log (newest first): ...`,
    });

    if (contract === TESTNET.registry && fn === "get_document") {
      const id = String(args[0]);
      const doc = this.docs.get(id);
      if (!doc) return contractError(2);
      const answer = ok(struct({ content_hash: bytes(doc.sha256), node_count: u32(0), owner: addr(doc.owner), updated_at: u64(1_796_000_000), version: u32(doc.version) }));
      if (this.archived.has(id)) return { ...answer, restorePreamble: { minResourceFee: "0", transactionData: EMPTY_TX_DATA } };
      return answer;
    }
    if (contract === TESTNET.signoff && fn === "registry") {
      return this.signoffRegistryError === null ? ok(addr(this.signoffRegistry)) : contractError(this.signoffRegistryError);
    }
    if (contract === TESTNET.signoff && fn === "get_reviewers") {
      const list = this.reviewers.get(String(args[0])) ?? [];
      return ok(xdr.ScVal.scvVec(list.map((r) => struct({ added_at: u64(1), added_by: addr(r), added_ledger: u32(1), reviewer: addr(r) }))));
    }
    if (contract === TESTNET.signoff && fn === "get_attestation") {
      const [docId, version, reviewer] = args as [string, number, string];
      const a = this.attestations.find((x) => x.docId === docId && x.version === version && x.reviewer === reviewer);
      if (!a) return ok(xdr.ScVal.scvVoid());
      return ok(
        struct({
          content_hash: a.contentHash ? bytes(a.contentHash) : xdr.ScVal.scvVoid(),
          ledger: u32(a.ledger),
          note_hash: bytes(a.noteHash),
          reviewer: addr(a.reviewer),
          timestamp: u64(1_796_000_000),
          version: u32(a.version),
        }),
      );
    }
    return { latestLedger: this.latestLedger, error: `HostError: no fake for ${contract}.${fn}` };
  }

  private getTransaction(params: { hash: string }): unknown {
    const window = {
      latestLedger: this.latestLedger,
      latestLedgerCloseTime: "1796300000",
      oldestLedger: this.oldestLedger,
      oldestLedgerCloseTime: "1795700000",
    };
    const raw = this.transactions.get(params.hash);
    return raw ? { ...window, ...raw } : { ...window, status: "NOT_FOUND", txHash: params.hash };
  }

  answer(method: string, params: Record<string, unknown>): unknown {
    switch (method) {
      case "getNetwork":
        return { passphrase: this.passphrase, protocolVersion: 23 };
      case "simulateTransaction":
        return this.simulate(params as { transaction: string });
      case "getTransaction":
        return this.getTransaction(params as { hash: string });
      default:
        throw new Error(`fake RPC has no ${method}`);
    }
  }
}

/** Serves `fake` on a random local port until `close`. */
export async function serve(fake: FakeRpc): Promise<{ url: string; close: () => Promise<void> }> {
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const { id, method, params } = JSON.parse(body);
      let reply: unknown;
      try {
        reply = { jsonrpc: "2.0", id, result: fake.answer(method, params ?? {}) };
      } catch (e) {
        reply = { jsonrpc: "2.0", id, error: { code: -32601, message: String(e) } };
      }
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(reply));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
