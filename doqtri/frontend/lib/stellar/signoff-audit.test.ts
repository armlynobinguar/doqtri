import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import type { DocChainEvent } from "@/lib/stellar/events-indexer";
import type { EventSource, LedgerEvent } from "@/lib/stellar/history";
import { MAX_VERSIONS_READ, rpcSignoffEvents, versionsToRead, withTxHashes } from "./signoff-audit";

describe("rpcSignoffEvents (DOQ-75)", () => {
  const DOC = "6ab2f80f-6d44-4456-89e9-8ca08aecf6ec";
  const REVIEWER = "GAVCMAE3ZHNFI4U3QJA2A6DD2VYVF7PHGCNNNUV4CW7JV5XMHFJZHQYE";
  const TX = "7263f2d4c7db7c7b858e62fc9d3da66e776c3db2eaa79a873503d177a71aec7b";

  function attestEvent(docId: string, ledger: number): LedgerEvent {
    return {
      id: `${ledger}-1`,
      ledger,
      ledgerClosedAt: "2026-12-06T12:10:00Z",
      txHash: TX,
      inSuccessfulContractCall: true,
      topic: [xdr.ScVal.scvSymbol("signoff"), xdr.ScVal.scvSymbol("attest"), nativeToScVal(docId, { type: "string" })],
      value: xdr.ScVal.scvVec([
        nativeToScVal(3, { type: "u32" }),
        new Address(REVIEWER).toScVal(),
        xdr.ScVal.scvBytes(Buffer.alloc(32, 7)),
      ]),
    } as unknown as LedgerEvent;
  }

  it("reads this note's attest events from the RPC window, filtered on its doc id", async () => {
    const asked: unknown[] = [];
    let served = false;
    const server: EventSource = {
      getHealth: async () => ({ oldestLedger: 6_000_000, latestLedger: 6_100_000 }),
      getEvents: async (request) => {
        asked.push(request);
        if (served) return { events: [], cursor: "" };
        served = true;
        return { events: [attestEvent(DOC, 6_099_000), attestEvent("other-doc", 6_099_001)], cursor: "" };
      },
    };
    const events = await rpcSignoffEvents(DOC, "CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD", server);
    expect(events).toEqual([
      expect.objectContaining({ tx_hash: TX, action: "attest", doc_id: DOC, decoded: expect.objectContaining({ version: 3, reviewer: REVIEWER }) }),
    ]);
    const filter = (asked[0] as { filters: { topics: string[][] }[] }).filters[0];
    expect(filter.topics[0][2]).toBe(nativeToScVal(DOC, { type: "string" }).toXDR("base64"));
  });

  it("finds an event anywhere in a week-long window on an RPC that scans 10,000 ledgers per request", async () => {
    // Testnet's behaviour, seen live: past 10,000 ledgers a request answers an
    // empty page with the cursor moved on, even with endLedger set.
    const events = [attestEvent(DOC, 6_098_500)];
    const server: EventSource = {
      getHealth: async () => ({ oldestLedger: 5_986_360, latestLedger: 6_107_319 }),
      getEvents: async (request) => {
        const r = request as { startLedger?: number; endLedger?: number };
        const start = r.startLedger ?? 0;
        const end = Math.min(r.endLedger ?? Infinity, start + 10_000);
        return { events: events.filter((e) => e.ledger >= start && e.ledger < end), cursor: `${BigInt(end) << BigInt(32)}-0` };
      },
    };
    const found = await rpcSignoffEvents(DOC, "C", server);
    expect(found.map((e) => e.tx_hash)).toEqual([TX]);
  });

  it("links an attestation the indexer missed", async () => {
    const events = await rpcSignoffEvents(DOC, "C", {
      getHealth: async () => ({ oldestLedger: 1, latestLedger: 100 }),
      getEvents: async () => ({ events: [attestEvent(DOC, 50)], cursor: "" }),
    });
    const linked = withTxHashes([], [{ version: 3, reviewer: REVIEWER, noteHash: "", contentHash: null, ledger: 50, timestamp: 0 }], events);
    expect(linked.attestations[0].txHash).toBe(TX);
  });
});

const owner = "GOWNER";
const alice = "CALICE";
const bob = "GBOB";

function event(action: string, ledger: number, decoded: Record<string, string | number>, tx: string): DocChainEvent {
  return {
    event_id: `${ledger}-${tx}`,
    ledger,
    ledger_closed_at: "2026-12-03T09:00:00Z",
    tx_hash: tx,
    kind: "signoff",
    action,
    doc_id: "doc",
    workspace_id: null,
    decoded,
  };
}

describe("versions read for attestations", () => {
  it("reads every version up to the cap, newest first", () => {
    expect(versionsToRead(3, [])).toEqual([3, 2, 1]);
    expect(versionsToRead(1, [1])).toEqual([1]);
  });

  it("past the cap: the latest versions plus the ones the indexer saw signed, never out of range", () => {
    const current = MAX_VERSIONS_READ + 10;
    const read = versionsToRead(current, [2, 2, 0, current + 1]);
    expect(read).toHaveLength(MAX_VERSIONS_READ + 1);
    expect(read[0]).toBe(current);
    expect(read).toContain(2);
    expect(read).not.toContain(0);
    expect(read).not.toContain(current + 1);
    expect(read).not.toContain(3);
  });
});

describe("transaction links from the indexer", () => {
  const reviewers = [
    { reviewer: alice, addedBy: owner, addedAt: 1_700_000_000, addedLedger: 120 },
    { reviewer: bob, addedBy: owner, addedAt: 1_700_000_100, addedLedger: 130 },
  ];
  const attestation = (version: number, reviewer: string) => ({
    version,
    reviewer,
    noteHash: "00".repeat(32),
    contentHash: null,
    ledger: 140,
    timestamp: 1_700_000_200,
  });

  it("links a reviewer to the add at their added_ledger, and an attestation to its own event", () => {
    const events = [
      event("add", 100, { reviewer: alice, owner }, "tx-first-add"),
      event("remove", 110, { reviewer: alice, owner }, "tx-remove"),
      event("add", 120, { reviewer: alice, owner }, "tx-second-add"),
      event("attest", 140, { version: 1, reviewer: alice, note_hash: "00".repeat(32) }, "tx-attest-v1"),
      event("attest", 141, { version: 2, reviewer: alice, note_hash: "00".repeat(32) }, "tx-attest-v2"),
    ];
    const linked = withTxHashes(reviewers, [attestation(2, alice), attestation(1, alice), attestation(1, bob)], events);
    expect(linked.reviewers.map((r) => r.txHash)).toEqual(["tx-second-add", null]);
    expect(linked.attestations.map((a) => a.txHash)).toEqual(["tx-attest-v2", "tx-attest-v1", null]);
  });

  it("shows the contract's records without links when the indexer has nothing", () => {
    const linked = withTxHashes(reviewers, [attestation(1, bob)], []);
    expect(linked.reviewers).toHaveLength(2);
    expect(linked.attestations[0]).toMatchObject({ reviewer: bob, version: 1, txHash: null });
  });
});
