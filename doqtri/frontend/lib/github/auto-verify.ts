import type { GitHubItem } from "@/lib/github/status";
import { statusRank } from "@/lib/github/status";

/*
 * What GitHub may do to a node on its own (WP-4.8, DOQ-76). Pure.
 *
 *   PR merged                          → Built
 *   PR merged, every check on its head
 *   commit green (check runs + statuses) → Verified
 *   anything else                      → nothing
 *
 * Stricter than the ship panel's suggestions (lib/github/status.ts), which
 * offer Verified on a merge with CI merely "not failing": unattended, a
 * node is Verified only on green checks. A move only ever goes forward
 * (never Verified → Built, never onto a status the node already has).
 *
 * The bot's on-chain power is broader than this: as a workspace editor the
 * registry would let it call update_document_as or anchor_as, or set any
 * status. assertBotWrite() is the narrow gate every bot write passes
 * through: set_node_status_as only, Built or Verified only, forward only,
 * tool "github-bot", pointing at the pull request.
 */

/** The tool name on every node record the bot writes; the audit page keys its label on it plus the signer. */
export const BOT_TOOL = "github-bot";

export type AutoStatus = "Built" | "Verified";

export type AutoTarget = {
  status: AutoStatus;
  /** The PR's URL: what the node's on-chain record points at. */
  artifactRef: string;
  evidence: { pr: number; url: string; merged: true; headSha: string; mergeSha: string | null; ci: string; checksUrl: string };
};

const PR_URL = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/(\d+)$/;

/** The status a pull request earns its node, or null when it earns none yet. */
export function autoTarget(item: GitHubItem): AutoTarget | null {
  if (item.kind !== "pull" || !item.merged) return null;
  const match = PR_URL.exec(item.url);
  if (!match) return null;
  return {
    status: item.ci === "success" ? "Verified" : "Built",
    artifactRef: item.url,
    evidence: {
      pr: Number(match[1]),
      url: item.url,
      merged: true,
      headSha: item.headSha,
      mergeSha: item.mergeCommitSha,
      ci: item.ci,
      checksUrl: `${item.url}/checks`,
    },
  };
}

/** The move to make, or null: only forward, never onto the same status, never a downgrade. */
export function forwardMove(current: string | null | undefined, target: AutoTarget | null): AutoTarget | null {
  if (!target) return null;
  return statusRank(target.status) > statusRank(current) ? target : null;
}

/** One registry call the bot may make. */
export type BotWrite = {
  fn: string;
  docId: string;
  nodeId: string;
  status: string;
  tool: string;
  artifactRef: string;
};

export class BotWriteRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BotWriteRefused";
  }
}

/**
 * Throws unless `write` is a write the bot is allowed: set_node_status_as,
 * to Built or Verified, forward of `current`, tool "github-bot", artifact a
 * GitHub pull request URL. Every bot submission calls this first.
 */
export function assertBotWrite(write: BotWrite, current: string | null | undefined): void {
  if (write.fn !== "set_node_status_as") {
    throw new BotWriteRefused(`The GitHub bot only calls set_node_status_as, not ${write.fn}.`);
  }
  if (write.status !== "Built" && write.status !== "Verified") {
    throw new BotWriteRefused(`The GitHub bot only sets Built or Verified, not ${write.status}.`);
  }
  if (statusRank(write.status) <= statusRank(current)) {
    throw new BotWriteRefused(`The GitHub bot never moves ${write.nodeId} from ${current} to ${write.status}.`);
  }
  if (write.tool !== BOT_TOOL) throw new BotWriteRefused(`The GitHub bot writes as ${BOT_TOOL}.`);
  if (!PR_URL.test(write.artifactRef)) throw new BotWriteRefused("The GitHub bot's artifact is the pull request's URL.");
  if (!write.docId || !write.nodeId) throw new BotWriteRefused("The GitHub bot needs a note and a node.");
}
