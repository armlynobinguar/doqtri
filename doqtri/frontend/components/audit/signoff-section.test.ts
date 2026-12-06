import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { AuditSignoff } from "@/lib/stellar/signoff-audit";

/*
 * The audit page's "Review sign-off" section (DOQ-62), rendered to static
 * markup as a signed-out visitor sees it: no sign-off button, the
 * contract's records, and a Stellar Expert link wherever the indexer had
 * the transaction.
 */

// The reviewer's sign-off form refreshes the page through the app router, which isn't mounted here.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.stubEnv("NEXT_PUBLIC_SIGNOFF_CONTRACT_ID", "CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD");
const { SignoffSection } = await import("./signoff-section");

const OWNER = "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H";
const REVIEWER = "CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD";
const ADD_TX = "a1".repeat(32);
const ATTEST_TX = "b2".repeat(32);

const render = (signoff: AuditSignoff | null) =>
  renderToStaticMarkup(createElement(SignoffSection, { docId: "doc-1", version: 2, signoff }));

describe("SignoffSection", () => {
  it("shows reviewers with who named them and when, and attestations per version with tx links", () => {
    const html = render({
      reviewers: [{ reviewer: REVIEWER, addedBy: OWNER, addedAt: 1_796_000_000, addedLedger: 6_052_500, txHash: ADD_TX }],
      versions: [
        {
          version: 2,
          attestations: [
            { version: 2, reviewer: REVIEWER, noteHash: "cd".repeat(32), contentHash: null, ledger: 6_052_600, timestamp: 1_796_000_600, txHash: ATTEST_TX },
          ],
        },
        {
          version: 1,
          attestations: [
            { version: 1, reviewer: REVIEWER, noteHash: "00".repeat(32), contentHash: null, ledger: 6_052_550, timestamp: 1_796_000_300, txHash: null },
          ],
        },
      ],
      unreadVersions: [],
    });
    expect(html).toContain("Review sign-off");
    expect(html).toContain("named by");
    expect(html).toContain(`https://stellar.expert/explorer/testnet/tx/${ADD_TX}`);
    expect(html).toContain(`https://stellar.expert/explorer/testnet/tx/${ATTEST_TX}`);
    expect(html.match(/data-testid="attestation-row"/g)).toHaveLength(2);
    expect(html).toContain("v2");
    expect(html).toContain("note sha256 cdcdcdcd…cdcdcdcd");
    // No note on v1, and no indexed transaction: the record still shows, without a link.
    expect(html.match(/note sha256/g)).toHaveLength(1);
    expect(html.match(/data-testid="signoff-tx"/g)).toHaveLength(2);
    // Signed out: the sign-off form is not there.
    expect(html).not.toContain("Sign off on version");
    expect(html).not.toContain('data-testid="signoff-partial"');
  });

  it("says the current version is signed off, or waiting with its count (DOQ-75)", () => {
    const reviewer = (r: string) => ({ reviewer: r, addedBy: OWNER, addedAt: 1, addedLedger: 1, txHash: null });
    const attestation = { version: 2, reviewer: REVIEWER, noteHash: "00".repeat(32), contentHash: null, ledger: 1, timestamp: 1, txHash: null };
    const waiting = render({ reviewers: [reviewer(REVIEWER), reviewer(OWNER)], versions: [{ version: 2, attestations: [attestation] }], unreadVersions: [] });
    expect(waiting).toContain("v2 waiting for sign-off (1/2)");
    const done = render({ reviewers: [reviewer(REVIEWER)], versions: [{ version: 2, attestations: [attestation] }], unreadVersions: [] });
    expect(done).toContain("v2 signed off (1/1)");
    expect(render({ reviewers: [], versions: [], unreadVersions: [] })).not.toContain('data-testid="signoff-status"');
  });

  it("says which versions couldn't be read and still shows the rest", () => {
    const html = render({
      reviewers: [],
      versions: [
        {
          version: 3,
          attestations: [
            { version: 3, reviewer: REVIEWER, noteHash: "00".repeat(32), contentHash: null, ledger: 1, timestamp: 1_796_000_000, txHash: null },
          ],
        },
      ],
      unreadVersions: [2, 1],
    });
    expect(html).toContain('data-testid="signoff-partial"');
    expect(html).toContain("Sign-offs on v2, v1 could not be read");
    expect(html.match(/data-testid="attestation-row"/g)).toHaveLength(1);
  });

  it("says so when nobody was named or signed, and when the ledger couldn't be read", () => {
    expect(render({ reviewers: [], versions: [], unreadVersions: [] })).toContain("hasn&#x27;t named any reviewers");
    expect(render({ reviewers: [], versions: [], unreadVersions: [] })).toContain("No reviewer has signed off on a version yet.");
    expect(render(null)).toContain("Sign-offs could not be read from the ledger right now.");
  });
});
