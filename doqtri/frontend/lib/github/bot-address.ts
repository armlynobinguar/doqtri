import { Keypair } from "@stellar/stellar-sdk";

/*
 * The Doqtri GitHub bot's public address (WP-4.8, DOQ-76), server-only:
 * derived from DOQTRI_GITHUB_BOT_SECRET and never the secret itself. Kept
 * apart from the signer (bot.ts) so the relay's checks can name the bot
 * without loading the submission code.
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

/** The bot's public address (G…), or null when it isn't configured or is malformed. */
export function botAddress(): string | null {
  try {
    return botKeypair()?.publicKey() ?? null;
  } catch {
    return null;
  }
}
