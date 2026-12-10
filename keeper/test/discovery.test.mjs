// Discovery against stand-in RPC / stellar.expert answers: no network.
import { Keypair, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { discoverExpert, discoverMarketEvents, discoverRegistryEvents, discoverSignoffEvents } from "../src/chain.mjs";
import { REGISTRY_TESTNET, registry } from "../src/keys.mjs";

const sym = (s) => xdr.ScVal.scvSymbol(s);
const event = (topics, value) => ({ topic: topics.map(sym), value: nativeToScVal(value) });

describe("discoverRegistryEvents", () => {
  it("collects doc ids from doqtri events, workspace ids from doqtri_ws events, both from assign/unassign", async () => {
    const calls = [];
    const server = {
      getLatestLedger: async () => ({ sequence: 500_000 }),
      getEvents: async (req) => {
        calls.push(req);
        return {
          cursor: "c1",
          events: [
            event(["doqtri", "register"], "doc-1"),
            event(["doqtri", "node"], "doc-1"),
            { topic: [sym("doqtri"), sym("update"), nativeToScVal("GABC")], value: nativeToScVal("doc-2") },
            { topic: [sym("doqtri_ws"), sym("edit_add")], value: nativeToScVal(["ws-1", "GSUBJ", "GCALLER"]) },
            { topic: [sym("doqtri_ws"), sym("revoker")], value: nativeToScVal("GREVOKER") },
            { topic: [sym("doqtri_ws"), sym("assign")], value: nativeToScVal(["doc-3", "ws-2", "GOWNER"]) },
            { topic: [sym("doqtri_ws"), sym("unassign")], value: nativeToScVal(["doc-4", "ws-3"]) },
          ],
        };
      },
    };
    const found = await discoverRegistryEvents(server, REGISTRY_TESTNET);
    expect(found.docIds.sort()).toEqual(["doc-1", "doc-2", "doc-3", "doc-4"]);
    expect(found.workspaceIds.sort()).toEqual(["ws-1", "ws-2", "ws-3"]);
    expect(calls[0].startLedger).toBe(380_000);
    const topics = calls[0].filters.flatMap((f) => f.topics);
    expect(topics).toContainEqual([sym("doqtri").toXDR("base64"), "*"]);
    expect(topics).toContainEqual([sym("doqtri").toXDR("base64"), "*", "*"]);
    expect(topics).toContainEqual([sym("doqtri_ws").toXDR("base64"), "*"]);
  });

  it("retries from the oldest retained ledger when the window starts too early", async () => {
    const starts = [];
    const server = {
      getLatestLedger: async () => ({ sequence: 500_000 }),
      getEvents: async (req) => {
        starts.push(req.startLedger);
        if (req.startLedger < 450_000) throw new Error("startLedger must be within the ledger range: 450000 - 500000");
        return { cursor: "c", events: [] };
      },
    };
    await discoverRegistryEvents(server, REGISTRY_TESTNET);
    expect(starts).toEqual([380_000, 450_000]);
  });
});

describe("discoverExpert", () => {
  it("follows pages and keeps each record's durability", async () => {
    const docKey = registry.doc(REGISTRY_TESTNET, "d").contractData().key().toXDR("base64");
    const page1 = Array.from({ length: 200 }, () => ({ key: docKey, durability: "persistent" }));
    const urls = [];
    const fetchImpl = async (url) => {
      urls.push(url);
      const body =
        urls.length === 1
          ? { _embedded: { records: page1 }, _links: { next: { href: "/explorer/testnet/contract-data/X?cursor=abc" } } }
          : { _embedded: { records: [{ key: sym("Tmp").toXDR("base64"), durability: "temporary" }] }, _links: {} };
      return { ok: true, json: async () => body };
    };
    const keys = await discoverExpert("https://api.stellar.expert/explorer/testnet", REGISTRY_TESTNET, fetchImpl);
    expect(keys).toHaveLength(201);
    expect(urls[1]).toBe("https://api.stellar.expert/explorer/testnet/contract-data/X?cursor=abc");
    expect(keys[200].contractData().durability().name).toBe("temporary");
    expect(keys[0].contractData().durability().name).toBe("persistent");
  });

  it("fails loudly on an HTTP error, after retrying a 5xx", async () => {
    const naps = [];
    await expect(discoverExpert("https://x", REGISTRY_TESTNET, async () => ({ ok: false, status: 503 }), async (ms) => naps.push(ms))).rejects.toThrow(/503 after 6 tries/);
    expect(naps).toEqual([2000, 4000, 8000, 16000, 32000]);
    await expect(discoverExpert("https://x", REGISTRY_TESTNET, async () => ({ ok: false, status: 404 }), async () => {})).rejects.toThrow(/HTTP 404$/);
  });

  it("waits out a 429 for its Retry-After, then goes on", async () => {
    const naps = [];
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      if (calls === 1) return { ok: false, status: 429, headers: new Headers({ "retry-after": "3" }) };
      return { ok: true, json: async () => ({ _embedded: { records: [] }, _links: {} }) };
    };
    expect(await discoverExpert("https://x", REGISTRY_TESTNET, fetchImpl, async (ms) => naps.push(ms))).toEqual([]);
    expect(naps).toEqual([3000]);
  });
});

const SIGNOFF = "CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD";
const MARKET = "CA6YPRXQ2IFGACBFLKWEFETGLZ2C5R7DG5TTBKTTP4AVYOF3HFOSBCC2";
const oneEventPage = (events, calls = []) => ({
  getLatestLedger: async () => ({ sequence: 500_000 }),
  getEvents: async (req) => {
    calls.push(req);
    return { cursor: "c", events };
  },
});

describe("discoverSignoffEvents", () => {
  it("collects documents from every signoff event and versions from attest", async () => {
    const reviewer = Keypair.random().publicKey();
    const calls = [];
    const server = oneEventPage(
      [
        { topic: [sym("signoff"), sym("add"), nativeToScVal("doc-1")], value: nativeToScVal([reviewer, reviewer]) },
        { topic: [sym("signoff"), sym("remove"), nativeToScVal("doc-2")], value: nativeToScVal([reviewer, reviewer]) },
        {
          topic: [sym("signoff"), sym("attest"), nativeToScVal("doc-1")],
          value: xdr.ScVal.scvVec([xdr.ScVal.scvU32(2), nativeToScVal(reviewer), xdr.ScVal.scvBytes(Buffer.alloc(32))]),
        },
        {
          topic: [sym("signoff"), sym("attest"), nativeToScVal("doc-1")],
          value: xdr.ScVal.scvVec([xdr.ScVal.scvU32(2), nativeToScVal(reviewer), xdr.ScVal.scvBytes(Buffer.alloc(32))]),
        },
      ],
      calls,
    );
    const found = await discoverSignoffEvents(server, SIGNOFF);
    expect(found.docIds.sort()).toEqual(["doc-1", "doc-2"]);
    expect(found.attestations).toEqual([{ docId: "doc-1", version: 2 }]);
    expect(calls[0].filters[0]).toMatchObject({ contractIds: [SIGNOFF], topics: [[sym("signoff").toXDR("base64"), "*", "*"]] });
  });
});

describe("discoverMarketEvents", () => {
  it("collects templates from every market event and buyers from sold", async () => {
    const buyer = Keypair.random().publicKey();
    const creator = Keypair.random().publicKey();
    const server = oneEventPage([
      { topic: [sym("market"), sym("listed")], value: nativeToScVal(["t-1", creator, 10n, creator, null]) },
      { topic: [sym("market"), sym("price")], value: nativeToScVal(["t-2", 5n]) },
      { topic: [sym("market"), sym("sold")], value: nativeToScVal(["t-1", buyer, 10n, 8n, 0n, 2n]) },
      { topic: [sym("market"), sym("tip")], value: nativeToScVal(["t-3", buyer, 1n]) },
    ]);
    const found = await discoverMarketEvents(server, MARKET);
    expect(found.templateIds.sort()).toEqual(["t-1", "t-2", "t-3"]);
    expect(found.purchases).toEqual([{ templateId: "t-1", buyer }]);
  });
});
