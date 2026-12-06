import Link from "next/link";
import { SignerAddress } from "@/components/audit/signer-address";
import { SignoffStatus } from "@/components/audit/signoff-status";
import { StatusTag } from "@/components/ui/status-tag";
import { inboxLabel, type InboxItem } from "@/lib/signoff/inbox";

/*
 * The reviewer's inbox (WP-4.8, DOQ-75): notes they were invited to
 * review. Signing happens on each note's audit page ("Sign off on version
 * N"), with the same wallet paths as the rest of the app: Freighter or the
 * passkey wallet.
 */
export function ReviewsView({ items }: { items: InboxItem[] | null }) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-col gap-5 px-4 py-8" data-testid="reviews-view">
      <header className="grid gap-1">
        <h1 className="display text-3xl">Reviews</h1>
        <p className="text-muted-foreground text-[13px]">
          Notes you were invited to review. Each sign-off is a write-once attestation on DoqtriSignoff, signed by your
          wallet on the note&apos;s audit page.
        </p>
      </header>
      {items === null ? (
        <p className="text-muted-foreground text-[13px]" data-testid="reviews-unavailable">
          Your review invites couldn&apos;t be read just now.
        </p>
      ) : items.length === 0 ? (
        <p className="text-muted-foreground text-[13px]" data-testid="reviews-empty">
          No invites yet. When a note&apos;s owner invites your wallet or your email, it shows here.
        </p>
      ) : (
        <ul className="glass divide-y divide-[var(--glass-lo)] rounded-2xl text-[13px]">
          {items.map((item) => (
            <li key={item.inviteId} className="grid gap-1.5 px-4 py-3" data-testid="review-item">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-[12px] break-all">{item.docId}</span>
                {item.state === "to-sign" ? (
                  <StatusTag tone="warning">to sign</StatusTag>
                ) : item.state === "signed" ? (
                  <StatusTag tone="verified">signed</StatusTag>
                ) : (
                  <StatusTag tone="planned">{item.state === "not-named" ? "invited" : item.state}</StatusTag>
                )}
              </div>
              <p className="text-muted-foreground" data-testid="review-label">
                {inboxLabel(item)}
              </p>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                <span className="text-muted-foreground inline-flex items-center gap-1">
                  as <SignerAddress address={item.reviewerAddress} />
                </span>
                <SignoffStatus progress={item.progress} />
                <Link
                  className="text-primary underline-offset-2 hover:underline"
                  href={`/d/${encodeURIComponent(item.docId)}#review-signoff`}
                  data-testid="review-open"
                >
                  {item.state === "to-sign" ? "Open and sign off →" : "Open audit page →"}
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
