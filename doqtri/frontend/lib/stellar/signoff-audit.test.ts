import { describe, expect, it } from "vitest";
import type { DocChainEvent } from "@/lib/stellar/events-indexer";
import { MAX_VERSIONS_READ, versionsToRead, withTxHashes } from "./signoff-audit";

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
