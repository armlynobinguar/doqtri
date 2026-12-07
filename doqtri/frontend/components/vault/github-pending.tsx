"use client";

import { useCallback, useEffect, useState } from "react";
import { GitMergeIcon, Loader2Icon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { StatusTag } from "@/components/ui/status-tag";
import { useWallet } from "@/components/vault/wallet-provider";
import { announceWrite } from "@/components/vault/receipt-card";
import { statusRank } from "@/lib/github/status";
import { DoqtriRegistry } from "@/lib/stellar/contract-client";
import { isFeeDeclined } from "@/lib/stellar/fee-preview";
import type { NodeStatus } from "@/lib/stellar/types";
import { loadWriteTarget, reportWorkspaceAssignment } from "@/lib/stellar/write-target";

/*
 * "From GitHub" in the ship panel (WP-4.8, DOQ-76): node moves the webhook
 * queued because this note's workspace hasn't made the Doqtri GitHub bot an
 * editor. The owner anchors all of them with one signature: one `anchor`
 * with the note's current on-chain hash (so no new version) and every
 * node's new status. Then the server marks resolved what the ledger shows.
 */

export type PendingMove = {
  id: string;
  nodeId: string;
  targetStatus: "Built" | "Verified";
  artifactRef: string;
  evidence: { pr?: number; ci?: string; url?: string };
  createdAt: string;
};

/** The writes one confirm makes: the highest queued status per node. */
export function confirmBatch(moves: readonly PendingMove[]): { nodeId: string; status: NodeStatus; tool: string; artifactRef: string }[] {
  const best = new Map<string, PendingMove>();
  for (const move of moves) {
    const seen = best.get(move.nodeId);
    if (!seen || statusRank(move.targetStatus) > statusRank(seen.targetStatus)) best.set(move.nodeId, move);
  }
  return [...best.values()].map((m) => ({ nodeId: m.nodeId, status: m.targetStatus, tool: "github", artifactRef: m.artifactRef }));
}

export function GithubPending({
  docId,
  chainHash,
  labels,
  onAnchored,
}: {
  docId: string;
  /** The note's current content hash on the ledger: re-anchoring it keeps the version. */
  chainHash: string;
  /** Node id → heading, for the list. */
  labels: Map<string, string>;
  onAnchored: () => void;
}) {
  const wallet = useWallet();
  const [moves, setMoves] = useState<PendingMove[] | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/github/pending?docId=${encodeURIComponent(docId)}`, { cache: "no-store" }).catch(() => null);
    setMoves(res?.ok ? ((await res.json()) as { moves: PendingMove[] }).moves : null);
  }, [docId]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  async function confirm() {
    if (!moves?.length) return;
    setBusy(true);
    try {
      const address = await wallet.ensureWallet();
      const target = await loadWriteTarget(docId);
      const receipt = await DoqtriRegistry.anchor(address, docId, chainHash, confirmBatch(moves), target);
      reportWorkspaceAssignment(receipt);
      announceWrite(receipt, `Anchored ${confirmBatch(moves).length} node move${moves.length === 1 ? "" : "s"} from GitHub`);
      await fetch("/api/github/pending", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ docId, txHash: receipt.txHash }),
      }).catch(() => null);
      await load();
      onAnchored();
    } catch (e) {
      if (isFeeDeclined(e)) toast.info(e.message);
      else toast.error(e instanceof Error ? e.message : "The node moves could not be anchored");
    } finally {
      setBusy(false);
    }
  }

  if (!moves?.length) return null;
  return (
    <section className="grid gap-2" aria-label="From GitHub" data-testid="github-pending">
      <span className="eyebrow">From GitHub</span>
      <ul className="grid gap-1 text-[11px]">
        {moves.map((m) => (
          <li key={m.id} className="flex items-center justify-between gap-2" data-testid="github-pending-move">
            <span className="min-w-0 truncate">{labels.get(m.nodeId) ?? m.nodeId}</span>
            <span className="flex shrink-0 items-center gap-1.5">
              <StatusTag tone={m.targetStatus === "Verified" ? "verified" : "info"}>{m.targetStatus}</StatusTag>
              <a className="underline decoration-foreground/30 underline-offset-2 hover:decoration-foreground" href={m.artifactRef} target="_blank" rel="noreferrer">
                {m.evidence.pr ? `PR #${m.evidence.pr}` : "PR"}
              </a>
            </span>
          </li>
        ))}
      </ul>
      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void confirm()} className="w-full max-lg:h-10">
        {busy ? <Loader2Icon className="animate-spin" /> : <GitMergeIcon />}
        Anchor {moves.length === 1 ? "this move" : `all ${moves.length}`} (one signature)
      </Button>
      <p className="text-muted-foreground text-[11px]">
        Merged pull requests linked to these nodes. Turn on auto-anchor in Settings → GitHub to have them signed for you.
      </p>
    </section>
  );
}
