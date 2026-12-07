import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

/*
 * loadAuditSignoff with the contract read faked (DOQ-62): one version that
 * can't be read drops only that version, not the whole section; a reviewer
 * list that can't be read still fails it.
 */

const reads = vi.hoisted(() => ({ getReviewers: vi.fn(), getAttestations: vi.fn() }));

vi.mock("@/lib/stellar/signoff-client", () => ({ DoqtriSignoff: reads }));
vi.mock("@/lib/stellar/events-indexer", () => ({ getDocEvents: async () => null }));

vi.stubEnv("NEXT_PUBLIC_SIGNOFF_CONTRACT_ID", "CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD");
const { loadAuditSignoff } = await import("./signoff-audit");

const REVIEWER = "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H";
const client = () => ({}) as SupabaseClient;
const attestation = (version: number) => ({
  version,
  reviewer: REVIEWER,
  noteHash: "00".repeat(32),
  contentHash: null,
  ledger: 100 + version,
  timestamp: 1_796_000_000,
});

beforeEach(() => {
  reads.getReviewers.mockReset().mockResolvedValue([{ reviewer: REVIEWER, addedBy: "GOWNER", addedAt: 1, addedLedger: 50 }]);
  reads.getAttestations.mockReset().mockImplementation(async (_doc: string, version: number) => {
    if (version === 2) throw new Error("simulation timed out");
    return [attestation(version)];
  });
});

describe("loadAuditSignoff", () => {
  it("keeps the versions that read and lists the ones that didn't", async () => {
    const signoff = await loadAuditSignoff(client, "doc-1", 3);
    expect(signoff.versions.map((v) => v.version)).toEqual([3, 1]);
    expect(signoff.unreadVersions).toEqual([2]);
    expect(signoff.reviewers).toHaveLength(1);
  });

  it("reports nothing unread when every version reads", async () => {
    reads.getAttestations.mockImplementation(async (_doc: string, version: number) => [attestation(version)]);
    expect((await loadAuditSignoff(client, "doc-1", 2)).unreadVersions).toEqual([]);
  });

  it("still fails as a whole when the reviewer list can't be read", async () => {
    reads.getReviewers.mockRejectedValue(new Error("rpc down"));
    await expect(loadAuditSignoff(client, "doc-1", 3)).rejects.toThrow("rpc down");
  });
});
