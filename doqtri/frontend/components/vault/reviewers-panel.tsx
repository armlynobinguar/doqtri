"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2Icon, UserCheckIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusTag } from "@/components/ui/status-tag";
import { useWallet } from "@/components/vault/wallet-provider";
import { announceWrite, ReceiptCard, type Receipt } from "@/components/vault/receipt-card";
import { SignerAddress } from "@/components/audit/signer-address";
import { SignoffStatus } from "@/components/audit/signoff-status";
import { isFeeDeclined } from "@/lib/stellar/fee-preview";
import { inviteState, parseInviteTarget, type InviteView } from "@/lib/signoff/invites";
import { signoffProgress, type SignoffProgress } from "@/lib/signoff/progress";
import { DoqtriSignoff, type SignoffReviewer } from "@/lib/stellar/signoff-client";

/*
 * "Request review" on an anchored note (WP-4.8, DOQ-62, DOQ-75).
 *
 * An admin or owner of the workspace invites a reviewer by Stellar address,
 * or by the email of a Doqtri account with a passkey wallet; the invite is
 * stored in Supabase (/api/signoff/invites) and reaches the reviewer's
 * Reviews inbox. The note's on-chain owner then names them on DoqtriSignoff
 * (`add_reviewer`), a transaction their wallet signs with the fee step; when
 * the owner is the one inviting, that follows at once. Removing is
 * `remove_reviewer`. Reviewers sign off from the note's audit page.
 *
 * The reviewer list and "waiting for sign-off (1/2)" are read from the
 * contract, never from the invites. Shown only when SIGNOFF_CONTRACT_ID is set.
 */

async function readInvites(docId: string): Promise<InviteView[] | null> {
  try {
    const res = await fetch(`/api/signoff/invites?docId=${encodeURIComponent(docId)}`, { cache: "no-store" });
    if (!res.ok) return null;
    return ((await res.json()) as { invites: InviteView[] }).invites;
  } catch {
    return null;
  }
}

async function sendInvite(docId: string, to: string): Promise<{ invite: InviteView } | { error: string }> {
  try {
    const res = await fetch("/api/signoff/invites", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ docId, to }),
    });
    const json = (await res.json().catch(() => ({}))) as { invite?: InviteView; error?: string };
    return json.invite ? { invite: json.invite } : { error: json.error ?? `The server answered ${res.status}.` };
  } catch {
    return { error: "The invite could not be sent. Check your connection." };
  }
}

async function withdrawInvite(docId: string, id: string): Promise<boolean> {
  const res = await fetch("/api/signoff/invites", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ docId, id }),
  }).catch(() => null);
  return res?.ok === true;
}

export function ReviewersPanel({ docId, owner, version }: { docId: string; owner: string | undefined; version: number | null }) {
  const wallet = useWallet();
  const me = wallet.sessionAddress ?? (wallet.identity.kind === "email" ? wallet.identity.smartWallet?.address : null) ?? null;
  const isOwner = me != null && me === owner;

  // null while loading; "error" when the ledger couldn't be read.
  const [reviewers, setReviewers] = useState<SignoffReviewer[] | null | "error">(null);
  const [progress, setProgress] = useState<SignoffProgress | null>(null);
  // null when the invites couldn't be read (no table yet, or not a member).
  const [invites, setInvites] = useState<InviteView[] | null>(null);
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);

  const load = useCallback(async () => {
    const [chain, stored] = await Promise.all([
      Promise.all([
        DoqtriSignoff.getReviewers(docId),
        version != null ? DoqtriSignoff.getAttestations(docId, version) : Promise.resolve([]),
      ]).catch(() => null),
      readInvites(docId),
    ]);
    setInvites(stored);
    if (!chain) {
      setReviewers("error");
      setProgress(null);
      return;
    }
    setReviewers(chain[0]);
    setProgress(version != null ? signoffProgress(version, chain[0], chain[1]) : null);
  }, [docId, version]);

  useEffect(() => {
    // Not awaited: the panel shows its loading state until the read returns.
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  async function change(kind: "reviewer-add" | "reviewer-remove", reviewer: string) {
    setBusy(kind === "reviewer-add" ? `add:${reviewer}` : reviewer);
    setReceipt(null);
    try {
      const source = await wallet.ensureWallet();
      const result =
        kind === "reviewer-add"
          ? await DoqtriSignoff.addReviewer(source, docId, reviewer)
          : await DoqtriSignoff.removeReviewer(source, docId, reviewer);
      setReceipt({ ...result, kind });
      announceWrite(result, kind === "reviewer-add" ? "Review requested on-chain" : "Reviewer removed on-chain");
      if (kind === "reviewer-remove") {
        // Removed on-chain: their invite goes too, so they can be invited again later.
        const live = (invites ?? []).find((i) => i.reviewerAddress === reviewer);
        if (live) await withdrawInvite(docId, live.id);
      }
      await load();
      void wallet.refreshBalance();
    } catch (e) {
      if (isFeeDeclined(e)) toast.info(e.message);
      else toast.error(e instanceof Error ? e.message : "The reviewer change failed");
    } finally {
      setBusy(null);
    }
  }

  async function invite() {
    setBusy("invite");
    const sent = await sendInvite(docId, target.trim());
    setBusy(null);
    if ("error" in sent) {
      toast.error(sent.error);
      return;
    }
    setTarget("");
    await load();
    if (isOwner) {
      // The owner names them on-chain right away: one more signature.
      await change("reviewer-add", sent.invite.reviewerAddress);
    } else {
      toast.success("Invited. The note's on-chain owner names them on-chain from this panel.");
    }
  }

  async function withdraw(invite: InviteView) {
    setBusy(`withdraw:${invite.id}`);
    const ok = await withdrawInvite(docId, invite.id);
    setBusy(null);
    if (!ok) toast.error("The invite could not be withdrawn");
    await load();
  }

  const parsed = target.trim() ? parseInviteTarget(target) : null;
  const invalid = parsed != null && "code" in parsed;
  const chainList = Array.isArray(reviewers) ? reviewers.map((r) => r.reviewer) : [];
  // Invites still waiting for the owner's add_reviewer.
  const pending = (invites ?? []).filter((i) => inviteState(i, chainList) === "invited");
  const emailOf = new Map((invites ?? []).filter((i) => i.invitedEmail).map((i) => [i.reviewerAddress, i.invitedEmail!]));

  return (
    <section aria-label="Reviewers" data-testid="reviewers-panel" className="grid gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="eyebrow">Reviewers</span>
        <SignoffStatus progress={progress} />
      </div>
      {reviewers === null ? (
        <p className="text-muted-foreground text-[11px]">Reading reviewers from the ledger…</p>
      ) : reviewers === "error" ? (
        <p className="text-muted-foreground text-[11px]">The reviewer list couldn&apos;t be read from the ledger just now.</p>
      ) : reviewers.length === 0 && pending.length === 0 ? (
        <p className="text-muted-foreground text-[11px]">No reviewers yet.</p>
      ) : (
        <ul className="grid gap-1 text-[11px]" data-testid="reviewer-list">
          {reviewers.map((r) => (
            <li key={r.reviewer} data-testid="reviewer-row" className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-1.5">
                <SignerAddress address={r.reviewer} />
                {emailOf.has(r.reviewer) ? <span className="text-muted-foreground truncate">{emailOf.get(r.reviewer)}</span> : null}
                {progress?.signedBy.includes(r.reviewer) ? (
                  <StatusTag tone="verified" title={`Signed v${progress.version} on-chain`}>
                    signed
                  </StatusTag>
                ) : null}
              </span>
              {isOwner ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 px-1.5 text-[11px]"
                  disabled={busy !== null}
                  aria-label={`Remove reviewer ${r.reviewer}`}
                  onClick={() => void change("reviewer-remove", r.reviewer)}
                >
                  {busy === r.reviewer ? <Loader2Icon className="animate-spin" /> : <XIcon />}
                  Remove
                </Button>
              ) : null}
            </li>
          ))}
          {pending.map((i) => (
            <li key={i.id} data-testid="invite-row" className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-1.5">
                <SignerAddress address={i.reviewerAddress} />
                {i.invitedEmail ? <span className="text-muted-foreground truncate">{i.invitedEmail}</span> : null}
                <StatusTag tone="planned" title="Invited in Doqtri; not yet named on-chain by the note's owner">
                  invited
                </StatusTag>
              </span>
              <span className="flex items-center">
                {isOwner ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 px-1.5 text-[11px]"
                    disabled={busy !== null}
                    onClick={() => void change("reviewer-add", i.reviewerAddress)}
                  >
                    {busy === `add:${i.reviewerAddress}` ? <Loader2Icon className="animate-spin" /> : <UserCheckIcon />}
                    Name on-chain
                  </Button>
                ) : null}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 px-1.5 text-[11px]"
                  disabled={busy !== null}
                  aria-label={`Withdraw the invite for ${i.reviewerAddress}`}
                  onClick={() => void withdraw(i)}
                >
                  {busy === `withdraw:${i.id}` ? <Loader2Icon className="animate-spin" /> : <XIcon />}
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}

      <form
        className="grid gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          if (target.trim() && !invalid) void invite();
        }}
      >
        <label className="text-muted-foreground grid gap-1 text-[11px]">
          Invite a reviewer: Stellar address or email
          <Input
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            placeholder="G…, C… or name@example.com"
            spellCheck={false}
            autoComplete="off"
            aria-invalid={invalid || undefined}
            className="h-8 font-mono text-[12px] max-lg:h-10 max-lg:text-base"
          />
        </label>
        {invalid && parsed && "message" in parsed ? <p className="text-destructive text-[11px]">{parsed.message}</p> : null}
        <Button
          type="submit"
          size="sm"
          variant="outline"
          disabled={busy !== null || target.trim() === "" || invalid}
          className="w-full max-lg:h-10"
        >
          {busy === "invite" || busy?.startsWith("add:") ? <Loader2Icon className="animate-spin" /> : <UserCheckIcon />}
          Request review
        </Button>
        <p className="text-muted-foreground text-[11px]">
          {isOwner
            ? "You then sign once to name them on-chain. They sign off from this note's audit page, or from Reviews in their vault."
            : owner
              ? "Admins can invite; the note's on-chain owner then names each reviewer on-chain."
              : "They can then sign off on a version from this note's audit page."}
        </p>
      </form>

      {receipt ? (
        <ReceiptCard
          receipt={receipt}
          onCopyHash={(hash) => void navigator.clipboard.writeText(hash).then(() => toast.success("Transaction hash copied"))}
        />
      ) : null}
    </section>
  );
}
