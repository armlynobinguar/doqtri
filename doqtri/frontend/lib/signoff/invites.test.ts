import { describe, expect, it } from "vitest";
import { checkInvite, inviteState, MAX_LIVE_INVITES, parseInviteTarget } from "@/lib/signoff/invites";

/* The invite rules (DOQ-75). */

const OWNER = "GAAXPUKGR7B6RJ6CSEYKB4QA3FBHS6LHQWWLMISPLY3I7CVM7JELFN6Q";
const R1 = "GAVCMAE3ZHNFI4U3QJA2A6DD2VYVF7PHGCNNNUV4CW7JV5XMHFJZHQYE";
const R2 = "GDXKMMUK6GGCTPCZJDKQJZFS6RQVQNKL4C7VR2WAGUNOORYYHGQ74V6N";
const CONTRACT = "CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD";

describe("parseInviteTarget", () => {
  it("takes a G or C address as typed, trimmed", () => {
    expect(parseInviteTarget(`  ${R1} `)).toEqual({ kind: "address", address: R1 });
    expect(parseInviteTarget(CONTRACT)).toEqual({ kind: "address", address: CONTRACT });
  });

  it("takes an email, lower-cased", () => {
    expect(parseInviteTarget(" Ana@Example.COM ")).toEqual({ kind: "email", email: "ana@example.com" });
  });

  it("sends wallet sign-in accounts' made-up emails back to their address", () => {
    expect(parseInviteTarget("gabc@stellar.doqtri.local")).toMatchObject({ code: "BAD_TARGET", message: /Stellar address instead/ });
  });

  it("refuses anything else", () => {
    for (const bad of ["", "   ", "GABC", R1.slice(0, -1) + "0", "not an email", "a@b", 42, null, undefined]) {
      expect(parseInviteTarget(bad)).toMatchObject({ code: "BAD_TARGET" });
    }
  });
});

describe("checkInvite", () => {
  const base = { address: R1, inviterRole: "admin", chainOwner: OWNER, liveInvites: [] as { reviewerAddress: string }[] };

  it("lets an admin or the owner invite a new reviewer to an anchored note", () => {
    expect(checkInvite(base)).toBeNull();
    expect(checkInvite({ ...base, inviterRole: "owner" })).toBeNull();
  });

  it("refuses editors, viewers and non-members", () => {
    for (const role of ["editor", "viewer", null]) {
      expect(checkInvite({ ...base, inviterRole: role })).toMatchObject({ code: "NOT_ADMIN" });
    }
  });

  it("needs the note anchored, since reviewers sign an anchored version", () => {
    expect(checkInvite({ ...base, chainOwner: null })).toMatchObject({ code: "NOT_ANCHORED" });
  });

  it("refuses the note's own on-chain owner", () => {
    expect(checkInvite({ ...base, address: OWNER })).toMatchObject({ code: "OWNER" });
  });

  it("refuses a second live invite for the same address", () => {
    expect(checkInvite({ ...base, liveInvites: [{ reviewerAddress: R1 }] })).toMatchObject({ code: "ALREADY_INVITED" });
    expect(checkInvite({ ...base, liveInvites: [{ reviewerAddress: R2 }] })).toBeNull();
  });

  it("stops at the contract's reviewer limit", () => {
    const full = Array.from({ length: MAX_LIVE_INVITES }, (_, i) => ({ reviewerAddress: `G${String(i).padStart(55, "A")}` }));
    expect(checkInvite({ ...base, liveInvites: full })).toMatchObject({ code: "TOO_MANY" });
    expect(checkInvite({ ...base, liveInvites: full.slice(1) })).toBeNull();
  });

  it("refuses an address that isn't one", () => {
    expect(checkInvite({ ...base, address: "ana@example.com" })).toMatchObject({ code: "BAD_TARGET" });
  });
});

describe("inviteState", () => {
  it("is invited until the owner names them on-chain", () => {
    expect(inviteState({ reviewerAddress: R1 }, [])).toBe("invited");
    expect(inviteState({ reviewerAddress: R1 }, [R2, R1])).toBe("reviewer");
  });
});
