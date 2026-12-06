"use client";

import { useState } from "react";
import { FileIcon } from "lucide-react";
import { PlanDiffList } from "@/components/audit/plan-diff-list";
import { StatusTag } from "@/components/ui/status-tag";
import type { ChainNodeState } from "@/lib/plan-diff/chain-state";
import { diffPlans, type PlanNode } from "@/lib/plan-diff/diff";
import { buildSnapshots, headingNodesOf, unplacedStatuses, type SnapshotInput } from "@/lib/plan-diff/snapshot";
import { sha256HexBytes } from "@/lib/stellar/hash";

/*
 * The diff itself (WP-4.8, DOQ-73), in the browser so a viewer can add
 * their own copies of the two versions. Each copy is hashed here and used
 * only if it is byte-for-byte the text anchored as that version: then its
 * headings are exactly that version's, and the diff compares headings
 * (added, dropped, renamed, moved) as well as the ledger's statuses.
 * Nothing is uploaded. Without both versions' headings the diff compares
 * the ledger's nodes by id, which is all the ledger can show.
 */

export type DiffSide = {
  version: number;
  contentHash: string;
  txHash: string | null;
  /** Ledger statuses as of this version, as [nodeId, state] pairs (serialisable). */
  state: [string, ChainNodeState][];
  /** Headings the server could vouch for: the owner's published note, when it matches this version. */
  published: PlanNode[] | null;
};

type Copy = { nodes: PlanNode[]; name: string };
type CopyError = { name: string; message: string };

/**
 * A viewer's copy of a version: its headings, if its SHA-256 is exactly the
 * version's anchored hash (raw bytes, as `sha256sum` and the audit page's
 * hash check do), else why it was not used.
 */
export async function readCopy(
  bytes: Uint8Array,
  side: Pick<DiffSide, "version" | "contentHash">,
  title: string | null,
): Promise<{ ok: true; nodes: PlanNode[] } | { ok: false; message: string }> {
  if ((await sha256HexBytes(bytes)) !== side.contentHash) {
    return { ok: false, message: `does not match v${side.version}'s anchored hash, so it was not used.` };
  }
  return { ok: true, nodes: headingNodesOf(title ?? "", new TextDecoder().decode(bytes)) };
}

export function PlanDiffView({ from, to, title }: { from: DiffSide; to: DiffSide; title: string | null }) {
  const [copies, setCopies] = useState<Record<number, Copy>>({});
  const [errors, setErrors] = useState<Record<number, CopyError | undefined>>({});

  const input = (side: DiffSide): SnapshotInput & { source: "published" | "copy" | null } => {
    const copy = copies[side.version];
    const headings = copy?.nodes ?? side.published;
    return {
      version: side.version,
      txHash: side.txHash,
      state: new Map(side.state),
      headings,
      source: copy ? "copy" : side.published ? "published" : null,
    };
  };
  const fromInput = input(from);
  const toInput = input(to);
  // Cheap enough to redo on every render: a plan has tens of headings, not thousands.
  const snapshots = buildSnapshots(fromInput, toInput);
  const diff = diffPlans(snapshots.from, snapshots.to);
  const unplaced = [...unplacedStatuses(fromInput), ...unplacedStatuses(toInput)];

  async function addCopy(side: DiffSide, file: File) {
    const result = await readCopy(new Uint8Array(await file.arrayBuffer()), side, title);
    if (!result.ok) {
      setErrors((e) => ({ ...e, [side.version]: { name: file.name, message: result.message } }));
      return;
    }
    setErrors((e) => ({ ...e, [side.version]: undefined }));
    setCopies((c) => ({ ...c, [side.version]: { nodes: result.nodes, name: file.name } }));
  }

  return (
    <div className="grid gap-5">
      <section className="grid gap-2" aria-label="Where this comes from">
        <ul className="text-muted-foreground grid gap-1.5 text-[13px]" data-testid="diff-provenance">
          <li className="flex flex-wrap items-center gap-2">
            <StatusTag tone="onchain">On-chain</StatusTag>
            Versions, their hashes and every node status, read from the ledger.
          </li>
          {[fromInput, toInput].map((side, i) => (
            <li key={i} className="flex flex-wrap items-center gap-2" data-testid={`headings-v${side.version}`}>
              {side.source ? (
                <StatusTag tone="verified">Hash-matched</StatusTag>
              ) : (
                <StatusTag tone="planned">No headings</StatusTag>
              )}
              {side.source === "copy"
                ? `Headings of v${side.version}: from your copy (${copies[side.version].name}), whose SHA-256 is v${side.version}'s anchored hash.`
                : side.source === "published"
                  ? `Headings of v${side.version}: published by the owner, and the note still hashes to v${side.version}'s anchored hash.`
                  : `Headings of v${side.version}: not public. Nodes are shown by position (root, h0, h1, …).`}
            </li>
          ))}
        </ul>
        {diff.matchedBy === "ids" ? (
          <p className="text-muted-foreground text-[12px]" data-testid="diff-by-id">
            Compared by node id: added, dropped, renamed and moved headings need both versions&apos; text. An id is a
            position in the plan, so after a heading is inserted above it, the same id can name a different heading.
          </p>
        ) : null}
      </section>

      <PlanDiffList diff={diff} />

      {unplaced.length ? (
        <p className="text-muted-foreground text-[12px]" data-testid="diff-unplaced">
          The ledger also holds statuses for {unplaced.join(", ")}, which no heading of that version sits at: the plan
          changed after they were written.
        </p>
      ) : null}

      <section className="glass grid gap-3 rounded-2xl px-5 py-4 text-[13px]" data-testid="diff-copies">
        <div>
          <h2 className="text-[15px] font-extrabold tracking-[-0.02em]">Compare headings from your copies</h2>
          <p className="text-muted-foreground text-[12px]">
            Doqtri keeps no copy of past versions, and only hashes are on-chain. If you have the .md of a version (the
            owner can download it with &ldquo;Anchored .md&rdquo;), add it: it is hashed in your browser and used only if
            it is exactly what was anchored. Nothing is uploaded.
          </p>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {[from, to].map((side, i) => (
            <label
              key={i}
              className="hover:border-foreground/40 flex cursor-pointer flex-col gap-1 rounded-xl border border-dashed border-[var(--glass-hi)] bg-[var(--glass)] px-3 py-3"
            >
              <span className="inline-flex items-center gap-1.5 font-semibold">
                <FileIcon className="size-3.5" /> Copy of v{side.version}
              </span>
              <span className="text-muted-foreground text-[12px]">
                {copies[side.version]
                  ? `Using ${copies[side.version].name}`
                  : errors[side.version]
                    ? `${errors[side.version]!.name} ${errors[side.version]!.message}`
                    : "Choose the .md file"}
              </span>
              <input
                type="file"
                accept=".md,.markdown,.txt,text/markdown,text/plain"
                className="sr-only"
                data-testid={`copy-input-v${side.version}`}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void addCopy(side, file);
                  e.target.value = "";
                }}
              />
            </label>
          ))}
        </div>
      </section>
    </div>
  );
}
