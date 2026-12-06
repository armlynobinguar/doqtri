import { BOT_TOOL } from "@/lib/github/auto-verify";

/*
 * "auto-verified by GitHub (bot G…)" (WP-4.8, DOQ-76): how the audit page,
 * the diff and the badge mark a status the Doqtri GitHub bot wrote.
 *
 * The label keys on the ledger, not on the tool name alone: the write's
 * signer must be the configured bot's address. A tool string anyone can
 * type ("github-bot") without the bot's signature gets no label.
 */

export type BotLabel = {
  text: string;
  /** The pull request the status came from. */
  prUrl: string;
  /** Its checks page on GitHub. */
  checksUrl: string;
};

const PR_URL = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/\d+$/;

export function shortBot(address: string): string {
  return `${address.slice(0, 4)}…${address.slice(-4)}`;
}

/** The label for one status record, or null when the bot didn't sign it. */
export function botLabel(
  record: { tool?: string | null; signer?: string | null; artifactRef?: string | null },
  bot: string | null | undefined,
): BotLabel | null {
  if (!bot || record.tool !== BOT_TOOL || record.signer !== bot) return null;
  const prUrl = record.artifactRef && PR_URL.test(record.artifactRef) ? record.artifactRef : null;
  if (!prUrl) return null;
  return { text: `auto-verified by GitHub (bot ${shortBot(bot)})`, prUrl, checksUrl: `${prUrl}/checks` };
}
