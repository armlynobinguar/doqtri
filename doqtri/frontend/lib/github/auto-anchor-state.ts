/*
 * Whether GitHub can anchor a workspace's node moves unattended (WP-4.8,
 * DOQ-76), as Settings → GitHub explains it. Pure.
 */

export type AutoAnchorState =
  /** The bot is an editor of this workspace on-chain: moves are signed at once. */
  | "enabled"
  /** It can be: an admin signs add_editor once. */
  | "available"
  /** A personal workspace isn't on-chain: moves wait for the owner's one-tap confirm. */
  | "personal"
  /** The deployment has no bot key, or the registry has no workspaces: every move waits. */
  | "unavailable"
  /** The ledger couldn't be read just now. */
  | "unknown";

export function autoAnchorState(params: {
  bot: string | null;
  registryEditors: boolean;
  personal: boolean;
  /** Whether the bot is an editor of the workspace on-chain; null when unread. */
  botIsEditor: boolean | null;
}): AutoAnchorState {
  if (!params.bot || !params.registryEditors) return "unavailable";
  if (params.personal) return "personal";
  if (params.botIsEditor === null) return "unknown";
  return params.botIsEditor ? "enabled" : "available";
}

export const AUTO_ANCHOR_COPY: Record<AutoAnchorState, string> = {
  enabled:
    "On. When a linked PR merges, its node moves to Built, and to Verified once every check is green, signed by the Doqtri GitHub bot. Revoke any time.",
  available:
    "Off. Node moves from GitHub wait in each note's ship panel for one signature. Turn it on to let the Doqtri GitHub bot sign them: you sign once to make it an editor of this workspace on-chain.",
  personal:
    "A personal workspace isn't on the ledger, so the bot can't be made its editor. Node moves from GitHub wait in each note's ship panel for one signature; move notes to a team workspace to anchor them automatically.",
  unavailable:
    "This deployment has no GitHub bot (or its registry has no workspaces). Node moves from GitHub wait in each note's ship panel for one signature.",
  unknown: "Whether the bot is an editor couldn't be read from the ledger just now.",
};
