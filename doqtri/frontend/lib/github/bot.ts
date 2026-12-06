import { Address, Keypair, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { assertBotWrite, BOT_TOOL, type AutoTarget } from "@/lib/github/auto-verify";
import { DoqtriRegistry } from "@/lib/stellar/contract-client";
import { submitRegistryCall } from "@/lib/stellar/server-signer";

/*
 * The Doqtri GitHub bot (WP-4.8, DOQ-76), server-only.
 *
 * Unattended anchoring needs a signer that isn't the owner's wallet. The
 * registry already has one kind: a workspace editor, whose *_as calls check
 * `signer.require_auth()` and the signer's membership. So a workspace opts
 * in by adding the bot's address as an editor (add_editor, signed once by
 * its owner or an admin in Settings → GitHub) and opts out with
 * remove_editor. No contract change, and the owner's auth is untouched:
 * nothing is signed in their name.
 *
 * The editor role lets the bot do more on-chain than it should (change a
 * note's hash with update_document_as or anchor_as, or set any status).
 * This module only ever submits set_node_status_as, after assertBotWrite()
 * (Built or Verified, forward only, tool "github-bot", the PR's URL). The
 * bot's address is on every write, so the audit page labels its statuses.
 *
 * The key is DOQTRI_GITHUB_BOT_SECRET (S…), a server env var, never in the
 * repo. Its account pays the bot's fees; on testnet it is funded by
 * Friendbot on first use (server-signer.ts).
 */

/** The bot's keypair, or null when DOQTRI_GITHUB_BOT_SECRET is unset. Throws on a malformed one. */
export function botKeypair(): Keypair | null {
  const secret = process.env.DOQTRI_GITHUB_BOT_SECRET?.trim();
  if (!secret) return null;
  try {
    return Keypair.fromSecret(secret);
  } catch {
    throw new Error("DOQTRI_GITHUB_BOT_SECRET is not a Stellar secret key.");
  }
}

/** The bot's public address (G…), or null when it isn't configured. Never the secret. */
export function botAddress(): string | null {
  try {
    return botKeypair()?.publicKey() ?? null;
  } catch {
    return null;
  }
}

export type BotAccess =
  | { ok: true; workspaceId: string }
  | { ok: false; reason: "no-bot" | "no-workspace" | "not-editor" | "unreachable" };

/**
 * Whether the bot may write this note's statuses: the note is assigned to a
 * workspace on-chain, and that workspace made the bot an editor. Anything
 * else falls back to the one-tap pending queue.
 */
export async function botAccess(docId: string, reads = DoqtriRegistry): Promise<BotAccess> {
  const bot = botAddress();
  if (!bot) return { ok: false, reason: "no-bot" };
  try {
    const workspaceId = await reads.readDocWorkspace(docId);
    if (!workspaceId) return { ok: false, reason: "no-workspace" };
    return (await reads.readIsEditor(workspaceId, bot)) ? { ok: true, workspaceId } : { ok: false, reason: "not-editor" };
  } catch {
    return { ok: false, reason: "unreachable" };
  }
}

/** set_node_status_as's arguments, in the contract's order. */
export function statusArgs(signer: string, docId: string, nodeId: string, target: Pick<AutoTarget, "status" | "artifactRef">): xdr.ScVal[] {
  return [
    new Address(signer).toScVal(),
    nativeToScVal(docId, { type: "string" }),
    nativeToScVal(nodeId, { type: "string" }),
    xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(target.status)]),
    nativeToScVal(BOT_TOOL, { type: "string" }),
    nativeToScVal(target.artifactRef, { type: "string" }),
  ];
}

/**
 * Signs and submits one status move as the bot; returns the transaction
 * hash. `current` is the node's status on the ledger now; the write is
 * refused before signing unless it moves forward.
 */
export async function submitBotStatus(
  docId: string,
  nodeId: string,
  target: Pick<AutoTarget, "status" | "artifactRef">,
  current: string | null,
  submit: typeof submitRegistryCall = submitRegistryCall,
): Promise<string> {
  const kp = botKeypair();
  if (!kp) throw new Error("DOQTRI_GITHUB_BOT_SECRET is not set.");
  assertBotWrite(
    { fn: "set_node_status_as", docId, nodeId, status: target.status, tool: BOT_TOOL, artifactRef: target.artifactRef },
    current,
  );
  return submit(kp, "set_node_status_as", statusArgs(kp.publicKey(), docId, nodeId, target));
}
