import { describe, expect, it, vi } from "vitest";
import { decodeAttestations, decodeReviewers } from "@/lib/stellar/signoff-client";
import fixture from "@/lib/stellar/signoff.fixture.json";
import { progressLabel, signedOffByLabel, signoffProgress } from "@/lib/signoff/progress";

/* One version's sign-off from the chain (DOQ-75). */

const A = "GA".padEnd(56, "A");
const B = "GB".padEnd(56, "B");
const C = "GC".padEnd(56, "C");
const att = (reviewer: string, version: number) => ({ reviewer, version });

describe("signoffProgress", () => {
  it("counts current reviewers who signed this version", () => {
    const p = signoffProgress(3, [{ reviewer: A }, { reviewer: B }], [att(A, 3)]);
    expect(p).toEqual({ version: 3, signed: 1, total: 2, signedBy: [A], state: "waiting" });
    expect(progressLabel(p)).toBe("waiting for sign-off (1/2)");
  });

  it("is signed off when every current reviewer signed", () => {
    const p = signoffProgress(3, [{ reviewer: A }, { reviewer: B }], [att(B, 3), att(A, 3)]);
    expect(p.state).toBe("signed-off");
    expect(progressLabel(p)).toBe("signed off (2/2)");
  });

  it("ignores attestations on other versions", () => {
    const p = signoffProgress(3, [{ reviewer: A }], [att(A, 2)]);
    expect(p).toMatchObject({ signed: 0, total: 1, signedBy: [], state: "waiting" });
  });

  it("counts a removed reviewer's sign-off in Signed off by N, not in the progress", () => {
    const p = signoffProgress(3, [{ reviewer: A }], [att(C, 3)]);
    expect(p).toMatchObject({ signed: 0, total: 1, signedBy: [C] });
    expect(signedOffByLabel(p.signedBy.length)).toBe("Signed off by 1");
  });

  it("has no label without reviewers, and no Signed off by without a signature", () => {
    const p = signoffProgress(1, [], []);
    expect(p.state).toBe("no-reviewers");
    expect(progressLabel(p)).toBeNull();
    expect(signedOffByLabel(0)).toBeNull();
  });

  it("reads the live testnet fixture as waiting for sign-off (1/2) on v3", () => {
    const p = signoffProgress(3, decodeReviewers(fixture.getReviewersXdr), decodeAttestations(fixture.getAttestationsV3Xdr));
    expect(progressLabel(p)).toBe("waiting for sign-off (1/2)");
    expect(p.signedBy).toEqual([fixture.reviewers[0]]);
  });
});

describe("loaders", () => {
  it("return nothing when the contract isn't configured", async () => {
    vi.resetModules();
    vi.doMock("@/lib/stellar/config", async (orig) => ({ ...(await orig<object>()), SIGNOFF_CONTRACT_ID: "" }));
    const { loadSignoffProgress, loadSignedBy } = await import("@/lib/signoff/progress");
    expect(await loadSignoffProgress("doc", 1)).toBeNull();
    expect((await loadSignedBy("doc", [1, 2])).size).toBe(0);
    vi.doUnmock("@/lib/stellar/config");
  });
});
