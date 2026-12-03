"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2Icon, UserCheckIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useWallet } from "@/components/vault/wallet-provider";
import { announceWrite, ReceiptCard, type Receipt } from "@/components/vault/receipt-card";
import { SignerAddress } from "@/components/audit/signer-address";
import { isFeeDeclined } from "@/lib/stellar/fee-preview";
import { DoqtriSignoff, isStellarAddress, type SignoffReviewer } from "@/lib/stellar/signoff-client";

/*
 * "Request review" on an anchored note (WP-4.8, DOQ-62): the note's on-chain
 * owner names reviewers by Stellar address (DoqtriSignoff `add_reviewer`)
 * and removes them (`remove_reviewer`); each is a transaction their wallet
 * signs, with the fee step. Reviewers then sign off from the note's audit
 * page. The list is read from the contract; anyone with the note open sees
 * it, only the owner can change it. Shown only when SIGNOFF_CONTRACT_ID is set.
 */
export function ReviewersPanel({ docId, owner }: { docId: string; owner: string | undefined }) {
  const wallet = useWallet();
  const me = wallet.sessionAddress ?? (wallet.identity.kind === "email" ? wallet.identity.smartWallet?.address : null) ?? null;
  const isOwner = me != null && me === owner;

  // null while loading; "error" when the ledger couldn't be read.
  const [reviewers, setReviewers] = useState<SignoffReviewer[] | null | "error">(null);
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);

  const load = useCallback(async () => {
    try {
      setReviewers(await DoqtriSignoff.getReviewers(docId));
    } catch {
      setReviewers("error");
    }
  }, [docId]);

  useEffect(() => {
    // Not awaited: the panel shows its loading state until the read returns.
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  async function change(kind: "reviewer-add" | "reviewer-remove", reviewer: string) {
    setBusy(kind === "reviewer-add" ? "add" : reviewer);
    setReceipt(null);
    try {
      const source = await wallet.ensureWallet();
      const result =
        kind === "reviewer-add"
          ? await DoqtriSignoff.addReviewer(source, docId, reviewer)
          : await DoqtriSignoff.removeReviewer(source, docId, reviewer);
      setReceipt({ ...result, kind });
      announceWrite(result, kind === "reviewer-add" ? "Review requested on-chain" : "Reviewer removed on-chain");
      if (kind === "reviewer-add") setAddress("");
      await load();
      void wallet.refreshBalance();
    } catch (e) {
      if (isFeeDeclined(e)) toast.info(e.message);
      else toast.error(e instanceof Error ? e.message : "The reviewer change failed");
    } finally {
      setBusy(null);
    }
  }

  const trimmed = address.trim();
  const invalid = trimmed !== "" && !isStellarAddress(trimmed);

  return (
    <section aria-label="Reviewers" data-testid="reviewers-panel" className="grid gap-2">
      <span className="eyebrow">Reviewers</span>
      {reviewers === null ? (
        <p className="text-muted-foreground text-[11px]">Reading reviewers from the ledger…</p>
      ) : reviewers === "error" ? (
        <p className="text-muted-foreground text-[11px]">The reviewer list couldn&apos;t be read from the ledger just now.</p>
      ) : reviewers.length === 0 ? (
        <p className="text-muted-foreground text-[11px]">No reviewers yet.</p>
      ) : (
        <ul className="grid gap-1 text-[11px]" data-testid="reviewer-list">
          {reviewers.map((r) => (
            <li key={r.reviewer} data-testid="reviewer-row" className="flex items-center justify-between gap-2">
              <SignerAddress address={r.reviewer} />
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
        </ul>
      )}

      {isOwner ? (
        <form
          className="grid gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (trimmed && !invalid) void change("reviewer-add", trimmed);
          }}
        >
          <label className="text-muted-foreground grid gap-1 text-[11px]">
            Reviewer&apos;s Stellar address
            <Input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="G… or C…"
              spellCheck={false}
              autoComplete="off"
              aria-invalid={invalid || undefined}
              className="h-8 font-mono text-[12px] max-lg:h-10 max-lg:text-base"
            />
          </label>
          {invalid ? <p className="text-destructive text-[11px]">That isn&apos;t a Stellar address (G… or C…).</p> : null}
          <Button
            type="submit"
            size="sm"
            variant="outline"
            disabled={busy !== null || trimmed === "" || invalid}
            className="w-full max-lg:h-10"
          >
            {busy === "add" ? <Loader2Icon className="animate-spin" /> : <UserCheckIcon />}
            Request review
          </Button>
          <p className="text-muted-foreground text-[11px]">
            They can then sign off on a version from this note&apos;s audit page.
          </p>
        </form>
      ) : owner ? (
        <p className="text-muted-foreground text-[11px]">Only the note&apos;s on-chain owner can name reviewers.</p>
      ) : null}

      {receipt ? (
        <ReceiptCard
          receipt={receipt}
          onCopyHash={(hash) => void navigator.clipboard.writeText(hash).then(() => toast.success("Transaction hash copied"))}
        />
      ) : null}
    </section>
  );
}
