import type { SupabaseClient } from "@supabase/supabase-js";
import { signoffProgress, type SignoffProgress } from "@/lib/signoff/progress";
import { DoqtriRegistry } from "@/lib/stellar/contract-client";
import { DoqtriSignoff } from "@/lib/stellar/signoff-client";

/*
 * A reviewer's inbox (WP-4.8, DOQ-75): the notes they were invited to
 * review, and where each stands on-chain. The invites come from Supabase
 * (RLS: an invitee reads the invites naming them); everything else is read
 * from the registry and DoqtriSignoff.
 */

export type InboxState =
  /** Invited, but the owner hasn't named them on DoqtriSignoff yet. */
  | "not-named"
  /** Named, and the current version isn't signed by them yet. */
  | "to-sign"
  /** They signed the current version. */
  | "signed"
  /** The note isn't on the ledger (or no longer). */
  | "not-anchored"
  /** The ledger couldn't be read just now. */
  | "unknown";

export type InboxItem = {
  inviteId: string;
  docId: string;
  reviewerAddress: string;
  invitedAt: string;
  state: InboxState;
  version: number | null;
  progress: SignoffProgress | null;
};

/** Where one invite stands, from what the chain says. Pure. */
export function inboxState(
  reviewerAddress: string,
  chain: { version: number | null; reviewers: readonly string[]; signedBy: readonly string[] } | null,
): InboxState {
  if (!chain) return "unknown";
  if (chain.version == null) return "not-anchored";
  if (!chain.reviewers.includes(reviewerAddress)) return "not-named";
  return chain.signedBy.includes(reviewerAddress) ? "signed" : "to-sign";
}

/** Waiting on the reviewer first, then the rest; newest invite first within each. */
export function sortInbox(items: InboxItem[]): InboxItem[] {
  const rank: Record<InboxState, number> = { "to-sign": 0, "not-named": 1, unknown: 2, signed: 3, "not-anchored": 4 };
  return [...items].sort((a, b) => rank[a.state] - rank[b.state] || b.invitedAt.localeCompare(a.invitedAt));
}

/** One line for the inbox. */
export function inboxLabel(item: Pick<InboxItem, "state" | "version">): string {
  switch (item.state) {
    case "to-sign":
      return `Waiting for your sign-off on v${item.version}`;
    case "signed":
      return `You signed off on v${item.version}`;
    case "not-named":
      return "Invited: the owner still has to name you on-chain";
    case "not-anchored":
      return "Not anchored";
    default:
      return "The ledger couldn't be read just now";
  }
}

/** The signed-in user's live invites (session client, so RLS applies), each with its chain state. */
export async function loadInbox(session: SupabaseClient): Promise<InboxItem[] | null> {
  const { data, error } = await session
    .from("signoff_invites")
    .select("id, document_id, reviewer_address, created_at")
    .is("revoked_at", null)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) return null;
  const rows = (data ?? []) as { id: string; document_id: string; reviewer_address: string; created_at: string }[];
  const items = await Promise.all(
    rows.map(async (row): Promise<InboxItem> => {
      let chain: Parameters<typeof inboxState>[1] = null;
      let progress: SignoffProgress | null = null;
      try {
        const doc = await DoqtriRegistry.readDocument(row.document_id);
        if (!doc) {
          chain = { version: null, reviewers: [], signedBy: [] };
        } else {
          const [reviewers, attestations] = await Promise.all([
            DoqtriSignoff.getReviewers(row.document_id),
            DoqtriSignoff.getAttestations(row.document_id, doc.version),
          ]);
          progress = signoffProgress(doc.version, reviewers, attestations);
          chain = { version: doc.version, reviewers: reviewers.map((r) => r.reviewer), signedBy: progress.signedBy };
        }
      } catch {
        chain = null;
      }
      return {
        inviteId: row.id,
        docId: row.document_id,
        reviewerAddress: row.reviewer_address,
        invitedAt: row.created_at,
        state: inboxState(row.reviewer_address, chain),
        version: chain?.version ?? null,
        progress,
      };
    }),
  );
  return sortInbox(items);
}
