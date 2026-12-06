import { describe, expect, it } from "vitest";
import { inboxLabel, inboxState, sortInbox, type InboxItem } from "@/lib/signoff/inbox";

/* A reviewer's inbox (DOQ-75): each invite's state from the chain. */

const ME = "GAVCMAE3ZHNFI4U3QJA2A6DD2VYVF7PHGCNNNUV4CW7JV5XMHFJZHQYE";
const OTHER = "GDXKMMUK6GGCTPCZJDKQJZFS6RQVQNKL4C7VR2WAGUNOORYYHGQ74V6N";

describe("inboxState", () => {
  it("is to-sign once named and the current version isn't signed by them", () => {
    expect(inboxState(ME, { version: 3, reviewers: [ME, OTHER], signedBy: [OTHER] })).toBe("to-sign");
  });

  it("is signed when they signed the current version", () => {
    expect(inboxState(ME, { version: 3, reviewers: [ME], signedBy: [ME] })).toBe("signed");
  });

  it("is not-named until the owner signs add_reviewer, whatever the invite says", () => {
    expect(inboxState(ME, { version: 3, reviewers: [OTHER], signedBy: [] })).toBe("not-named");
  });

  it("tells apart a note off the ledger and a ledger that can't be read", () => {
    expect(inboxState(ME, { version: null, reviewers: [], signedBy: [] })).toBe("not-anchored");
    expect(inboxState(ME, null)).toBe("unknown");
  });
});

describe("sortInbox and inboxLabel", () => {
  const item = (state: InboxItem["state"], invitedAt: string): InboxItem => ({
    inviteId: invitedAt,
    docId: "d",
    reviewerAddress: ME,
    invitedAt,
    state,
    version: 3,
    progress: null,
  });

  it("puts what waits on the reviewer first, newest first", () => {
    const sorted = sortInbox([item("signed", "3"), item("to-sign", "1"), item("not-named", "4"), item("to-sign", "2")]);
    expect(sorted.map((i) => `${i.state}:${i.invitedAt}`)).toEqual(["to-sign:2", "to-sign:1", "not-named:4", "signed:3"]);
  });

  it("says what is waiting", () => {
    expect(inboxLabel({ state: "to-sign", version: 3 })).toBe("Waiting for your sign-off on v3");
    expect(inboxLabel({ state: "signed", version: 3 })).toBe("You signed off on v3");
    expect(inboxLabel({ state: "not-named", version: 3 })).toMatch(/name you on-chain/);
  });
});
