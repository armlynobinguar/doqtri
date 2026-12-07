import type { ChainNodeEvent, ChainVersion, DocumentHistory } from "@/lib/stellar/history";

/*
 * What the ledger itself says about each anchored version (WP-4.8, DOQ-73).
 *
 * The registry stores only the latest hash and each node's latest status,
 * but every write is kept in Horizon and the audit page rebuilds them
 * (lib/stellar/history.ts). Per version that gives:
 *   - the content hash, the transaction, its time and signer;
 *   - each node's status as of that version: every status write made while
 *     that version, or an earlier one, was current (`docVersion <= v`).
 * It does not give the headings. A node is a positional id (`root`, `h0`,
 * `h1`, ...), the text is never on-chain, and `anchor` writes only the nodes
 * whose status changed, so a heading that never had a status, or was
 * deleted, leaves no trace there. Heading names come from elsewhere and
 * are checked against these hashes (see snapshot.ts).
 */

export type ChainNodeState = {
  status: string;
  /** The transaction that set this status. */
  txHash: string;
  closedAt: string;
  /** The version that was current when it was set. */
  docVersion: number;
  tool: string;
  artifactRef: string;
  /** The wallet that signed it, when history could read it (DOQ-76 labels the GitHub bot's). */
  signer?: string | null;
};

/** Node id -> its latest status as of `version`, in the order nodes first appeared. */
export function chainStateAt(nodeEvents: readonly ChainNodeEvent[], version: number): Map<string, ChainNodeState> {
  const state = new Map<string, ChainNodeState>();
  for (const event of nodeEvents) {
    if (event.docVersion > version) continue;
    state.set(event.nodeId, {
      status: event.status,
      txHash: event.txHash,
      closedAt: event.closedAt,
      docVersion: event.docVersion,
      tool: event.tool,
      artifactRef: event.artifactRef,
      signer: event.signer,
    });
  }
  return state;
}

/**
 * The versions a diff may compare: every version history found, numbered,
 * oldest first. An incomplete history numbers versions by what was found,
 * which can be wrong (as the audit page says), so it offers none.
 */
export function comparableVersions(history: Pick<DocumentHistory, "versions" | "incomplete"> | null): ChainVersion[] {
  if (!history || history.incomplete) return [];
  return [...history.versions].sort((a, b) => a.version - b.version);
}
