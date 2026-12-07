import { ChevronRightIcon } from "lucide-react";
import { StatusTag } from "@/components/ui/status-tag";
import { expertTxUrl } from "@/lib/stellar/config";
import type { DocumentHistory, PendingChainWrite } from "@/lib/stellar/history";

/*
 * A note's on-chain version history in the ship panel. Versions come from
 * the ledger (lib/stellar/history.ts). A paid write the relay answered 202
 * for (DOQ-5) has no version until a ledger has it, so it is listed on top
 * with a Pending badge; once it lands it is read as a version like any
 * other and the badge is gone. Only writes that make a version are listed:
 * a pending node-status write would otherwise show as a version that never
 * comes.
 */

/** Registry calls that leave a new document version (register, anchor, update). */
const VERSION_FNS: ReadonlySet<string> = new Set([
  "register_document",
  "update_document",
  "anchor",
  "anchor_as",
  "update_document_as",
]);

/** What the list reads: the ledger's versions and the index's pending writes. */
export type VersionList = Pick<DocumentHistory, "versions" | "pending">;

export function shortHash(hash: string): string {
  return `${hash.slice(0, 6)}…${hash.slice(-6)}`;
}

/** The pending writes that will each become a version once they land. */
export function pendingVersions(pending: readonly PendingChainWrite[] | undefined): PendingChainWrite[] {
  return (pending ?? []).filter((write) => VERSION_FNS.has(write.fn));
}

/** Whether there is anything to list: versions, or version writes still pending. */
export function hasVersionHistory(history: VersionList | null): history is VersionList {
  return history != null && (history.versions.length > 0 || pendingVersions(history.pending).length > 0);
}

/** Which versions' text is stored (DOQ-74), and how. */
export type StoredVersions = readonly { version: number; source: "anchor" | "backfill" }[];

export function VersionHistory({
  history,
  current = null,
  compareHref = null,
  stored = null,
  onAddCopy = null,
}: {
  history: VersionList;
  /** The ledger's current version, shown on the summary line. */
  current?: number | null;
  /** The public plan vs shipped page (DOQ-73), offered once there are two versions. */
  compareHref?: string | null;
  /** Versions whose text is stored; null when unknown, which hides the markers. */
  stored?: StoredVersions | null;
  /**
   * Offered on versions with no stored text, to editors: an uploaded .md is
   * stored only if the server finds its hash on the ledger for that version.
   */
  onAddCopy?: ((version: number, file: File) => void) | null;
}) {
  const versions = [...history.versions].reverse();
  const storedBy = new Map((stored ?? []).map((s) => [s.version, s.source]));
  const pending = pendingVersions(history.pending).reverse();
  return (
    <details className="group/history text-[11px]">
      <summary className="text-muted-foreground hover:text-foreground flex cursor-pointer list-none items-center gap-1.5 select-none [&::-webkit-details-marker]:hidden">
        <ChevronRightIcon
          aria-hidden
          className="size-3 shrink-0 group-open/history:rotate-90"
          strokeWidth={1.75}
        />
        <span className="min-w-0 flex-1 truncate">
          Version history ({history.versions.length}
          {pending.length ? `, ${pending.length} pending` : ""})
        </span>
        {current != null ? (
          <StatusTag tone="onchain" className="font-mono" title="Current version on the ledger">
            v{current}
          </StatusTag>
        ) : null}
      </summary>
      <ol className="mt-1.5 grid gap-1">
        {pending.map((p) => (
          <li key={p.txHash} className="flex items-center justify-between gap-2 font-mono" data-testid="version-pending">
            <StatusTag tone="warning" title="Sent; waiting for a ledger to confirm it">
              Pending
            </StatusTag>
            <a
              className="text-foreground underline decoration-foreground/30 underline-offset-2 hover:decoration-foreground"
              href={expertTxUrl(p.txHash)}
              target="_blank"
              rel="noreferrer"
              title={p.createdAt ? `Sent ${new Date(p.createdAt).toLocaleString()}` : undefined}
            >
              tx →
            </a>
          </li>
        ))}
        {versions.map((v) => (
          <li key={v.txHash} className="flex items-center justify-between gap-2 font-mono" data-testid={`version-v${v.version}`}>
            <span>v{v.version}</span>
            <span className="text-muted-foreground" title={v.contentHash}>
              {shortHash(v.contentHash)}
            </span>
            {stored == null ? null : storedBy.has(v.version) ? (
              <span
                className="text-muted-foreground font-sans"
                data-testid="version-text-stored"
                title={`This version's text is stored (${storedBy.get(v.version) === "backfill" ? "uploaded" : "saved when anchored"}); the diff checks it against this hash before using it`}
              >
                text ✓
              </span>
            ) : onAddCopy ? (
              <label
                className="text-foreground cursor-pointer font-sans underline decoration-foreground/30 underline-offset-2 hover:decoration-foreground"
                title={`Add v${v.version}'s .md: stored only if its SHA-256 is this version's anchored hash`}
              >
                add .md
                <input
                  type="file"
                  accept=".md,.markdown,.txt,text/markdown,text/plain"
                  className="sr-only"
                  data-testid={`version-add-copy-v${v.version}`}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) onAddCopy(v.version, file);
                    e.target.value = "";
                  }}
                />
              </label>
            ) : (
              <span className="text-muted-foreground font-sans" title="This version's text is not stored">
                no text
              </span>
            )}
            <a
              className="text-foreground underline decoration-foreground/30 underline-offset-2 hover:decoration-foreground"
              href={expertTxUrl(v.txHash)}
              target="_blank"
              rel="noreferrer"
              title={new Date(v.closedAt).toLocaleString()}
            >
              tx →
            </a>
          </li>
        ))}
      </ol>
      {compareHref && history.versions.length > 1 ? (
        <a
          className="text-foreground mt-1.5 inline-block underline decoration-foreground/30 underline-offset-2 hover:decoration-foreground"
          href={compareHref}
          target="_blank"
          rel="noreferrer"
          data-testid="compare-versions"
        >
          Compare versions (plan vs shipped) →
        </a>
      ) : null}
    </details>
  );
}
