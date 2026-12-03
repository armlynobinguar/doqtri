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
  });

  it("says so when nobody was named or signed, and when the ledger couldn't be read", () => {
    expect(render({ reviewers: [], versions: [] })).toContain("hasn&#x27;t named any reviewers");
    expect(render({ reviewers: [], versions: [] })).toContain("No reviewer has signed off on a version yet.");
    expect(render(null)).toContain("Sign-offs could not be read from the ledger right now.");
  });
});
