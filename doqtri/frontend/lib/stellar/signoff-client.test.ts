import { describe, expect, it } from "vitest";
import { DoqtriError } from "@/lib/stellar/errors";
import { sha256Hex } from "@/lib/stellar/hash";
import { isStellarAddress, noteHash, signoffError, SIGNOFF_ERRORS, signoffVersionProblem, ZERO_HASH } from "./signoff-client";

describe("sign-off errors", () => {
  // The simulation's HostError text, as the RPC returns it.
  const hostError = (code: number) =>
    new Error(`HostError: Error(Contract, #${code})\n\nEvent log (newest first):\n   0: [Diagnostic Event] ...`);

  it("maps each contract error 1-7 to its own readable message", () => {
    const expected: Record<number, RegExp> = {
      1: /isn't anchored on-chain yet/,
      2: /isn't a reviewer of this note/,
      3: /already a reviewer/,
      4: /20 reviewers/,
      5: /version of the note isn't on the registry/,
      6: /already signed off on this version/,
      7: /50 sign-offs/,
    };
    for (const code of [1, 2, 3, 4, 5, 6, 7]) {
      const e = signoffError(hostError(code));
      expect(e).toBeInstanceOf(DoqtriError);
      expect(e.code).toBe(SIGNOFF_ERRORS[code][0]);
      expect(e.message).toMatch(expected[code]);
    }
  });

  it("does not read the contract's codes as the registry's", () => {
    // Registry #1 is "already exists" and #2 "not found" in mapWalletError.
    expect(signoffError(hostError(1)).code).toBe("NOT_FOUND");
    expect(signoffError(hostError(2)).code).toBe("NOT_REVIEWER");
    expect(signoffError(hostError(12)).code).not.toBe("NOT_REVIEWER");
  });

  it("explains a signature from the wrong wallet, and keeps typed errors", () => {
    expect(signoffError(new Error("HostError: Error(Auth, InvalidAction)")).code).toBe("NOT_AUTHORIZED");
    const declined = new DoqtriError("FEE_DECLINED", "Cancelled before signing this step.");
    expect(signoffError(declined)).toBe(declined);
  });
});

describe("note hash", () => {
  it("is 32 zero bytes without a note, else SHA-256 of its UTF-8", async () => {
    expect(await noteHash("")).toBe(ZERO_HASH);
    expect(await noteHash("  \n")).toBe(ZERO_HASH);
    expect(ZERO_HASH).toHaveLength(64);
    expect(await noteHash("Looks right to me ✓")).toBe(await sha256Hex("Looks right to me ✓"));
    expect(await noteHash("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});

describe("reviewer address", () => {
  it("accepts G… accounts and C… contract accounts only", () => {
    expect(isStellarAddress("GATIH76SLMO4USROC7KTUCNMBTBRSTGBVHCMNXLGEZRK4CKEFP5SLM2X")).toBe(true);
    expect(isStellarAddress("CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD")).toBe(true);
    expect(isStellarAddress("GATIH76SLMO4USROC7KTUCNMBTBRSTGBVHCMNXLGEZRK4CKEFP5SLM2Y")).toBe(false);
    expect(isStellarAddress("someone@example.com")).toBe(false);
  });
});

describe("sign-off version guard (a cached page)", () => {
  it("signs only when the page's version is still the registry's current one", () => {
    expect(signoffVersionProblem(2, 2)).toBeNull();
    expect(signoffVersionProblem(2, 3)).toBe("A newer version (v3) was anchored; reload to sign off on it.");
    expect(signoffVersionProblem(2, null)).toMatch(/couldn't be read/);
  });
});
