import { StatusTag } from "@/components/ui/status-tag";
import { formatSummary, type PlanChange, type PlanDiff, type PlanNode } from "@/lib/plan-diff/diff";
import { expertTxUrl } from "@/lib/stellar/config";
import { botLabel } from "@/lib/github/bot-label";

/*
 * The diff's rows (WP-4.8, DOQ-73): one per change, each linked to the
 * transaction that anchored it on stellar.expert, and marked with where it
 * comes from. A status change is read from the ledger. An added, dropped,
 * renamed or moved heading is read from hash-matched text: the ledger holds
 * the hash that proves the text, not the headings themselves. Without
 * headings, an added node is one the ledger first gave a status.
 */

const KIND: Record<PlanChange["kind"], { label: string; tone: "verified" | "danger" | "info" | "planned" | "onchain" }> = {
  added: { label: "Added", tone: "verified" },
  dropped: { label: "Dropped", tone: "danger" },
  renamed: { label: "Renamed", tone: "info" },
  moved: { label: "Moved", tone: "info" },
  status: { label: "Status", tone: "onchain" },
};

function name(node: PlanNode): React.ReactNode {
  if (node.id === "root") return node.label ? `${node.label} (title)` : <span className="font-mono">root</span>;
  return node.label ?? <span className="font-mono">{node.id}</span>;
}

function detail(change: PlanChange): React.ReactNode {
  switch (change.kind) {
    case "added":
      return change.to.status ? `arrived as ${change.to.status}` : "no status yet";
    case "dropped":
      return change.from.status ? `was ${change.from.status}` : "had no status";
    case "renamed":
      return <>was &ldquo;{change.from.label}&rdquo;</>;
    case "moved":
      return change.to.path?.length ? `now under ${change.to.path.join(" › ")}` : "now at the top level";
    case "status":
      return `${change.from.status ?? "no status"} → ${change.to.status ?? "no status"}`;
  }
}

function subject(change: PlanChange): PlanNode {
  return change.kind === "dropped" ? change.from : change.to;
}

/** Whether a change is read from the ledger itself, or from hash-matched text. */
export function changeSource(change: PlanChange, matchedBy: PlanDiff["matchedBy"]): "on-chain" | "hash-matched text" {
  if (change.kind === "status") return "on-chain";
  if (matchedBy === "ids") return "on-chain";
  return "hash-matched text";
}

/** The GitHub bot's label for the status a change arrived at, when the bot signed it (DOQ-76). */
export function changeBotLabel(change: PlanChange, bot: string | null | undefined) {
  if (change.kind !== "status" && change.kind !== "added") return null;
  return change.to.statusBy ? botLabel(change.to.statusBy, bot) : null;
}

export function PlanDiffList({ diff, bot = null }: { diff: PlanDiff; bot?: string | null }) {
  return (
    <div className="grid gap-3" data-testid="plan-diff">
      <p className="text-[15px] font-semibold" data-testid="plan-diff-summary">
        {formatSummary(diff.summary)}
      </p>
      {diff.changes.length ? (
        <ol className="glass divide-y divide-[var(--glass-lo)] rounded-2xl text-[13px]">
          {diff.changes.map((change, i) => {
            const node = subject(change);
            const verified = change.kind !== "dropped" && change.kind !== "renamed" && change.kind !== "moved" && change.to.status === "Verified";
            const auto = changeBotLabel(change, bot);
            return (
              <li
                key={`${change.kind}-${node.id}-${i}`}
                data-kind={change.kind}
                className="grid gap-1 px-4 py-2.5 sm:grid-cols-[5.5rem_1fr_auto] sm:items-center sm:gap-4"
              >
                <StatusTag tone={verified ? "verified" : KIND[change.kind].tone}>{KIND[change.kind].label}</StatusTag>
                <span className="grid min-w-0 gap-0.5">
                  <span className="truncate">{name(node)}</span>
                  <span className="text-muted-foreground text-[12px]">
                    {detail(change)} · <span data-testid="change-source">{changeSource(change, diff.matchedBy)}</span>
                  </span>
                  {auto ? (
                    <span className="text-muted-foreground flex flex-wrap items-center gap-x-1.5 text-[12px]" data-testid="change-auto-verified">
                      {auto.text} ·
                      <a className="text-primary underline-offset-2 hover:underline" href={auto.prUrl} target="_blank" rel="noreferrer">
                        PR →
                      </a>
                      <a className="text-primary underline-offset-2 hover:underline" href={auto.checksUrl} target="_blank" rel="noreferrer">
                        checks →
                      </a>
                    </span>
                  ) : null}
                </span>
                {change.txHash ? (
                  <a
                    className="text-primary underline-offset-2 hover:underline"
                    href={expertTxUrl(change.txHash)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    tx →
                  </a>
                ) : (
                  <span className="text-muted-foreground text-[12px]">no tx found</span>
                )}
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="text-muted-foreground text-[14px]">
          Nothing the ledger or the headings can show changed between these versions.
        </p>
      )}
    </div>
  );
}
