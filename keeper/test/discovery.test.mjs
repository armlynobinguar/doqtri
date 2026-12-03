// Discovery against stand-in RPC / stellar.expert answers: no network.
import { nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { discoverExpert, discoverRegistryEvents } from "../src/chain.mjs";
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

  it("fails loudly on an HTTP error", async () => {
    await expect(discoverExpert("https://x", REGISTRY_TESTNET, async () => ({ ok: false, status: 503 }))).rejects.toThrow(/503/);
  });
});
