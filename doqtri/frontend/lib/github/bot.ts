import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { assertBotWrite, BOT_TOOL, type AutoTarget } from "@/lib/github/auto-verify";
import { botAddress, botKeypair } from "@/lib/github/bot-address";
import { DoqtriRegistry } from "@/lib/stellar/contract-client";
import { ChainCallRefused, submitRegistryCall } from "@/lib/stellar/server-signer";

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

export { botAddress, botKeypair };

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
 * One bot transaction at a time per server process. Every write is sourced
 * from the bot's one account, so two sent at once would carry the same
 * sequence number and one would never land (seen live on testnet).
 */
let queue: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

/** Pause before the one retry of a write that failed in transit. */
export const RETRY_DELAY_MS = 2_000;

/**
 * Signs and submits one status move as the bot; returns the transaction
 * hash. `current` is the node's status on the ledger now; the write is
 * refused before signing unless it moves forward. A write the network
 * didn't include (a stale sequence after another instance's write, a slow
 * ledger) is tried once more with a fresh sequence; a contract refusal is
 * not retried.
 */
export async function submitBotStatus(
  docId: string,
  nodeId: string,
  target: Pick<AutoTarget, "status" | "artifactRef">,
  current: string | null,
  submit: typeof submitRegistryCall = submitRegistryCall,
  retryDelayMs: number = RETRY_DELAY_MS,
): Promise<string> {
  const kp = botKeypair();
  if (!kp) throw new Error("DOQTRI_GITHUB_BOT_SECRET is not set.");
  assertBotWrite(
    { fn: "set_node_status_as", docId, nodeId, status: target.status, tool: BOT_TOOL, artifactRef: target.artifactRef },
    current,
  );
  const args = statusArgs(kp.publicKey(), docId, nodeId, target);
  return oneAtATime(async () => {
    try {
      return await submit(kp, "set_node_status_as", args);
    } catch (e) {
      if (e instanceof ChainCallRefused) throw e;
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
      return submit(kp, "set_node_status_as", args);
    }
  });
}
