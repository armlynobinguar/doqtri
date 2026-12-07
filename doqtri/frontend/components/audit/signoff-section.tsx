import { ReviewerSignoff } from "@/components/audit/reviewer-signoff";
import { SignerAddress } from "@/components/audit/signer-address";
import { SignoffStatus } from "@/components/audit/signoff-status";
import { signoffProgress } from "@/lib/signoff/progress";
import { StatusTag } from "@/components/ui/status-tag";
import { expertContractUrl, expertTxUrl, SIGNOFF_CONTRACT_ID } from "@/lib/stellar/config";
import type { AuditSignoff } from "@/lib/stellar/signoff-audit";
import { ZERO_HASH } from "@/lib/stellar/signoff-client";

/*
 * The audit page's "Review sign-off" section (WP-4.8, DOQ-62): the note's
 * reviewers, who named them and when, and each version's attestations, read
 * from DoqtriSignoff with transaction links from the events indexer
 * (lib/stellar/signoff-audit.ts, loaded with the rest of the page). A
 * signed-in reviewer also gets "Sign off on version N" (ReviewerSignoff).
 * The page leaves it out when the contract isn't configured.
 */

function formatDate(seconds: number): string {
  return (
    new Date(seconds * 1000).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }) + " UTC"
  );
}

function short(hash: string): string {
  return `${hash.slice(0, 8)}…${hash.slice(-8)}`;
}

function TxLink({ hash }: { hash: string | null }) {
  if (!hash) return null;
  return (
    <a
      className="text-primary underline-offset-2 hover:underline"
      href={expertTxUrl(hash)}
      target="_blank"
      rel="noreferrer"
      data-testid="signoff-tx"
    >
      Stellar Expert →
    </a>
  );
}

/** `signoff` null: the contract couldn't be read. */
export function SignoffSection({ docId, version, signoff }: { docId: string; version: number; signoff: AuditSignoff | null }) {
  if (!SIGNOFF_CONTRACT_ID) return null;

  return (
    <section className="grid gap-3" aria-labelledby="review-signoff" data-testid="review-signoff">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="review-signoff" className="text-xl font-extrabold tracking-[-0.03em]">
          Review sign-off
        </h2>
        {signoff ? (
          <SignoffStatus
            progress={signoffProgress(
              version,
              signoff.reviewers,
              signoff.versions.find((v) => v.version === version)?.attestations ?? [],
            )}
          />
        ) : null}
      </div>
      {signoff === null ? (
        <p className="text-muted-foreground text-[14px]">
          Sign-offs could not be read from the ledger right now. This says nothing about the document; try again in
          a moment.
        </p>
      ) : (
        <>
          <h3 className="eyebrow text-foreground/80">Reviewers</h3>
          {signoff.reviewers.length === 0 ? (
            <p className="text-muted-foreground text-[14px]">The owner hasn&apos;t named any reviewers.</p>
          ) : (
            <ul className="glass divide-y divide-[var(--glass-lo)] rounded-2xl text-[13px]" data-testid="audit-reviewers">
              {signoff.reviewers.map((r) => (
                <li key={r.reviewer} className="grid gap-1 px-4 py-2.5 sm:grid-cols-[1fr_auto] sm:items-center sm:gap-4">
                  <span className="grid min-w-0 gap-0.5">
                    <SignerAddress address={r.reviewer} />
                    <span className="text-muted-foreground flex flex-wrap items-center gap-x-1 text-[12px]">
                      named by <SignerAddress address={r.addedBy} /> on {formatDate(r.addedAt)}
                    </span>
                  </span>
                  <TxLink hash={r.txHash} />
                </li>
              ))}
            </ul>
          )}

          <h3 className="eyebrow text-foreground/80">Attestations</h3>
          {signoff.unreadVersions.length > 0 ? (
            <p data-testid="signoff-partial" className="text-warning text-[13px]">
              Sign-offs on {signoff.unreadVersions.map((v) => `v${v}`).join(", ")} could not be read from the ledger
              just now, so some may be missing below.
            </p>
          ) : null}
          {signoff.versions.length === 0 ? (
            <p className="text-muted-foreground text-[14px]">No reviewer has signed off on a version yet.</p>
          ) : (
            <ol className="glass divide-y divide-[var(--glass-lo)] rounded-2xl text-[13px]" data-testid="audit-attestations">
              {signoff.versions.flatMap(({ version: v, attestations }) =>
                attestations.map((a) => (
                  <li
                    key={`${v}-${a.reviewer}`}
                    data-testid="attestation-row"
                    className="grid gap-1 px-4 py-2.5 sm:grid-cols-[3rem_1fr_auto] sm:items-center sm:gap-4"
                  >
                    <StatusTag tone="verified" className="justify-self-start font-mono">
                      v{v}
                    </StatusTag>
                    <span className="grid min-w-0 gap-0.5">
                      <span className="flex flex-wrap items-center gap-x-1">
                        signed off by <SignerAddress address={a.reviewer} />
                      </span>
                      <span className="text-muted-foreground text-[12px]">
                        {formatDate(a.timestamp)} · ledger {a.ledger.toLocaleString("en-US")}
                      </span>
                      {a.noteHash !== ZERO_HASH ? (
                        <span className="text-muted-foreground font-mono text-[12px]" title={a.noteHash}>
                          note sha256 {short(a.noteHash)}
                        </span>
                      ) : null}
                    </span>
                    <TxLink hash={a.txHash} />
                  </li>
                )),
              )}
            </ol>
          )}
          <p className="text-muted-foreground text-[12px]">
            Read from the DoqtriSignoff contract{" "}
            <a
              className="text-primary font-mono underline-offset-2 hover:underline"
              href={expertContractUrl(SIGNOFF_CONTRACT_ID)}
              target="_blank"
              rel="noreferrer"
            >
              {short(SIGNOFF_CONTRACT_ID)}
            </a>
            . A sign-off says the reviewer accepted that version; a reviewer&apos;s note is kept off-chain, only its
            hash is recorded.
          </p>
          <ReviewerSignoff
            docId={docId}
            version={version}
            reviewers={signoff.reviewers.map((r) => r.reviewer)}
            signedBy={signoff.versions.find((v) => v.version === version)?.attestations.map((a) => a.reviewer) ?? []}
          />
        </>
      )}
    </section>
  );
}
