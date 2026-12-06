import { isStellarAddress } from "@/lib/stellar/signoff-client";

/*
 * The rules for inviting a reviewer (WP-4.8, DOQ-75), pure so they are
 * tested on their own. /api/signoff/invites applies them before storing an
 * invite; the contract still has the last word on-chain (the owner signs
 * add_reviewer, and only reviewers on its list can attest).
 */

/** DoqtriSignoff's MAX_REVIEWERS: more live invites than that could never all be named. */
export const MAX_LIVE_INVITES = 20;

/** Wallet sign-in accounts have a made-up email; they are invited by address. */
const WALLET_EMAIL = /@stellar\.doqtri\.local$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type InviteTarget = { kind: "address"; address: string } | { kind: "email"; email: string };

export type InviteRefusal = {
  code: "BAD_TARGET" | "NOT_ADMIN" | "NOT_ANCHORED" | "OWNER" | "ALREADY_INVITED" | "TOO_MANY" | "NO_WALLET";
  message: string;
};

/** What the owner typed: a Stellar address, or an email (lower-cased). */
export function parseInviteTarget(input: unknown): InviteTarget | InviteRefusal {
  const value = typeof input === "string" ? input.trim() : "";
  if (isStellarAddress(value)) return { kind: "address", address: value };
  if (EMAIL.test(value) && value.length <= 254) {
    if (WALLET_EMAIL.test(value)) {
      return { code: "BAD_TARGET", message: "That account signs in with a wallet: invite its Stellar address instead." };
    }
    return { kind: "email", email: value.toLowerCase() };
  }
  return { code: "BAD_TARGET", message: "Enter a reviewer's Stellar address (G… or C…) or the email of their Doqtri account." };
}

/** Why an email can't be invited: no confirmed account with a passkey wallet on this network. */
export const NO_WALLET_FOR_EMAIL: InviteRefusal = {
  code: "NO_WALLET",
  message:
    "No Doqtri account with a passkey wallet on this network uses that email. Ask them to sign up and create their wallet, or invite their Stellar address.",
};

/**
 * Whether `address` may be invited to review the note. Null when it may.
 * `chainOwner` is the note's owner on the registry (null when not anchored:
 * reviewers sign off on anchored versions, and only the owner can name them).
 */
export function checkInvite(params: {
  address: string;
  inviterRole: string | null;
  chainOwner: string | null;
  liveInvites: readonly { reviewerAddress: string }[];
}): InviteRefusal | null {
  const { address, inviterRole, chainOwner, liveInvites } = params;
  if (inviterRole !== "admin" && inviterRole !== "owner") {
    return { code: "NOT_ADMIN", message: "Only an admin of this workspace can invite reviewers." };
  }
  if (!isStellarAddress(address)) {
    return { code: "BAD_TARGET", message: "That isn't a Stellar address (G… or C…)." };
  }
  if (!chainOwner) {
    return { code: "NOT_ANCHORED", message: "Anchor the note first: reviewers sign off on an anchored version." };
  }
  if (address === chainOwner) {
    return { code: "OWNER", message: "That is the note's own on-chain owner, who can't review their own note." };
  }
  if (liveInvites.some((i) => i.reviewerAddress === address)) {
    return { code: "ALREADY_INVITED", message: "That reviewer is already invited." };
  }
  if (liveInvites.length >= MAX_LIVE_INVITES) {
    return { code: "TOO_MANY", message: `A note can have at most ${MAX_LIVE_INVITES} reviewers.` };
  }
  return null;
}

/** An invite as the owner's panel and the inbox show it. */
export type InviteView = {
  id: string;
  documentId: string;
  reviewerAddress: string;
  invitedEmail: string | null;
  createdAt: string;
};

/**
 * Where an invite stands, from the chain's reviewer list: "invited" until
 * the owner signs add_reviewer, then "reviewer".
 */
export function inviteState(invite: Pick<InviteView, "reviewerAddress">, chainReviewers: readonly string[]): "invited" | "reviewer" {
  return chainReviewers.includes(invite.reviewerAddress) ? "reviewer" : "invited";
}
