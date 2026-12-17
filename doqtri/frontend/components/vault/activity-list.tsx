import { ChevronLeftIcon, ChevronRightIcon, RotateCwIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusTag } from "@/components/ui/status-tag";
import { expertTxUrl } from "@/lib/stellar/config";
import { cn } from "@/lib/utils";

/*
 * The account page's "Recent on-chain activity" list. A passkey wallet's
 * entries come from chain_writes, where a paid write the relay answered 202
 * for is pending until the chain-jobs run settles it (DOQ-5): it shows a
 * Pending badge until then, and a failed one shows as failed.
 */

export type Activity = {
  hash: string;
  label: string;
  detail: string | null;
  at: string;
  ok: boolean;
  /** Follows the label and stays whole when a narrow screen cuts the label short. */
  labelEnd?: string;
  /** Sent, but no ledger had confirmed it when this was read. */
  pending?: boolean;
  /** Horizon's place for a classic account's transaction, to read on from. */
  pagingToken?: string;
};

export const WRITE_LABELS: Record<string, string> = {
  register_document: "Registered a note",
  update_document: "Anchored a new version",
  anchor: "Anchored a note",
  set_node_status: "Synced a mindmap node",
  // Team notes (WP-1.4): written as a workspace editor.
  anchor_as: "Anchored a team note",
  update_document_as: "Anchored a new version of a team note",
  set_node_status_as: "Synced a team note's mindmap node",
  assign_document: "Shared a note with its workspace",
  unassign_document: "Took a note out of its workspace",
};

/** A chain_writes row as the list shows it; rows from before DOQ-5 carry no status and are confirmed. */
export function writeActivity(
  row: { tx_hash: string; fn: string; created_at: string; status?: string | null },
  title: string | null,
): Activity {
  const failed = row.status === "failed";
  return {
    hash: row.tx_hash,
    label: WRITE_LABELS[row.fn] ?? "Wrote on-chain",
    detail: title,
    at: row.created_at,
    ok: !failed,
    ...(failed ? { labelEnd: " (failed)" } : {}),
    ...(row.status === "pending" ? { pending: true } : {}),
  };
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/**
 * `paged`: keeps room for a full page (five rows), so a short last one doesn't move the buttons under it.
 * Each row stays two lines tall for the same reason: long text is cut short, not wrapped.
 */
export function ActivityList({ activity, paged = false }: { activity: Activity[]; paged?: boolean }) {
  return (
    <ul className={cn("divide-border -my-1 divide-y text-base", paged && "min-h-[17rem]")} data-testid="activity-list">
      {activity.map((a) => (
        <li key={a.hash} className="flex items-center gap-3 py-2">
          <span className="grid min-w-0 flex-1">
            <span className={cn("flex min-w-0", !a.ok && "text-warning")} title={a.label + (a.labelEnd ?? "")}>
              <span className="truncate">{a.label}</span>
              {a.labelEnd ? <span className="shrink-0 whitespace-pre">{a.labelEnd}</span> : null}
            </span>
            <span className="text-muted-foreground truncate text-sm">
              {a.detail ? `${a.detail} · ` : ""}
              {formatDate(a.at)}
            </span>
          </span>
          {a.pending ? (
            <StatusTag tone="warning" data-testid="activity-pending" title="Sent; waiting for a ledger to confirm it">
              Pending
            </StatusTag>
          ) : null}
          <a
            href={expertTxUrl(a.hash)}
            target="_blank"
            rel="noopener noreferrer"
            className="text-muted-foreground hover:text-foreground font-mono text-sm"
          >
            {a.hash.slice(0, 6)}…{a.hash.slice(-4)}
          </a>
        </li>
      ))}
    </ul>
  );
}

/**
 * Page turns for the list, and a retry when one failed. The buttons keep focus
 * while disabled, so a keyboard user's stays put as a page loads.
 */
export function ActivityPager({
  page,
  hasNext,
  busy,
  error,
  onPage,
  onRetry,
}: {
  page: number;
  hasNext: boolean;
  busy: boolean;
  error: string | null;
  onPage: (page: number) => void;
  onRetry: () => void;
}) {
  const paged = page > 1 || hasNext;
  if (!paged && !error) return null;
  return (
    <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-sm">
      {error ? (
        <div className="flex flex-wrap items-center gap-2" data-testid="activity-error">
          <p role="alert">{error}</p>
          <Button type="button" size="xs" variant="outline" loading={busy} onClick={onRetry} data-testid="activity-retry">
            <RotateCwIcon />
            Try again
          </Button>
        </div>
      ) : null}
      {paged ? (
        <nav className="ml-auto flex items-center gap-2" aria-label="Activity pages">
          <span className="tabular-nums" data-testid="activity-page" aria-live="polite">
            Page {page}
          </span>
          <Button
            type="button"
            size="icon-sm"
            variant="outline"
            aria-label="Previous page"
            disabled={busy || page <= 1}
            focusableWhenDisabled
            onClick={() => onPage(page - 1)}
            data-testid="activity-prev"
          >
            <ChevronLeftIcon />
          </Button>
          <Button
            type="button"
            size="icon-sm"
            variant="outline"
            aria-label="Next page"
            disabled={busy || !hasNext}
            focusableWhenDisabled
            onClick={() => onPage(page + 1)}
            data-testid="activity-next"
          >
            <ChevronRightIcon />
          </Button>
        </nav>
      ) : null}
    </div>
  );
}
