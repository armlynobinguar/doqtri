"use client";

import { useEffect, useRef, useState } from "react";
import { CoinsIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatFeeXlm, setFeeConfirmer, type FeePreview } from "@/lib/stellar/fee-preview";

/*
 * The fee step before every fee-bearing signature (DOQ-67). Writes call
 * confirmFee(preview) (lib/stellar/fee-preview.ts) after simulating and
 * before the wallet or passkey prompt; this host, mounted once in the vault
 * layout, answers it. Reviewer writes (DOQ-62) get it by calling confirmFee
 * the same way, or for free when they go through payAndRelay. Sponsored
 * writes skip it: the user pays nothing, and the receipt says what Doqtri paid.
 * FeeSummary is the copy on its own, for an inline step.
 */

/** Whether the estimate is already above what the signature allows, so the write would be refused. */
export function overCap(preview: FeePreview): boolean {
  return !preview.sponsored && preview.estimatedTotal > preview.maxAuthorized;
}

/** The preview's words: what the user is told before signing. */
export function FeeSummary({ preview }: { preview: FeePreview }) {
  const estimate = formatFeeXlm(preview.estimatedTotal);
  const max = formatFeeXlm(preview.maxAuthorized);
  if (preview.sponsored) {
    return (
      <div className="grid gap-1.5" data-testid="fee-summary">
        <p className="text-foreground">
          <span data-testid="fee-estimate">Sponsored by Doqtri (≈ {estimate} XLM)</span>
        </p>
        <p className="text-muted-foreground">You pay nothing for this write.</p>
      </div>
    );
  }
  return (
    <div className="grid gap-1.5" data-testid="fee-summary">
      {preview.relay ? (
        <p className="text-foreground">
          <span data-testid="fee-estimate">You&apos;ll be charged about {estimate} XLM.</span>{" "}
          <span data-testid="fee-max">
            Doqtri&apos;s safety cap for this write is {max} XLM; the relay refuses anything above it.
          </span>
        </p>
      ) : (
        <p className="text-foreground">
          <span data-testid="fee-estimate">Estimated fee ≈ {estimate} XLM</span>
          {" · "}
          <span data-testid="fee-max">up to {max} XLM authorised</span>
          {" · "}
          the network may charge less; this is an estimate
        </p>
      )}
      <p className="text-muted-foreground text-xs leading-relaxed">
        Resource fee {formatFeeXlm(preview.resourceFeeStroops)} XLM + inclusion fee{" "}
        {formatFeeXlm(preview.inclusionFeeStroops)} XLM. This is an estimate, not a cap: the fee can come out
        higher, but never above {max} XLM.
      </p>
      {overCap(preview) ? (
        <p className="text-destructive text-xs leading-relaxed" role="alert" data-testid="fee-over-cap">
          This write is estimated above the {max} XLM allowed, so it would be refused. Cancel and try again later, or
          with fewer changes at once.
        </p>
      ) : null}
    </div>
  );
}

type Pending = { preview: FeePreview; resolve: (ok: boolean) => void };

/** Registers itself as the fee confirmer while mounted and shows each preview in a dialog. */
export function FeeConfirmHost() {
  const [pending, setPending] = useState<Pending | null>(null);
  const current = useRef<Pending | null>(null);
  const cancelButton = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    setFeeConfirmer(
      (preview) =>
        new Promise<boolean>((resolve) => {
          // Writes are one at a time; a newer request supersedes a stale one.
          current.current?.resolve(false);
          current.current = { preview, resolve };
          setPending(current.current);
        }),
    );
    return () => {
      setFeeConfirmer(null);
      current.current?.resolve(false);
      current.current = null;
    };
  }, []);

  function answer(ok: boolean) {
    current.current?.resolve(ok);
    current.current = null;
    setPending(null);
  }

  return (
    <Dialog open={pending !== null} onOpenChange={(open) => !open && answer(false)}>
      {/* Cancel takes focus, so Enter never authorises a fee by default. */}
      <DialogContent className="sm:max-w-[440px]" initialFocus={cancelButton}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CoinsIcon className="size-4" strokeWidth={1.75} aria-hidden />
            Network fee
          </DialogTitle>
          <DialogDescription render={<div />}>{pending ? <FeeSummary preview={pending.preview} /> : null}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button ref={cancelButton} variant="ghost" data-testid="fee-cancel" onClick={() => answer(false)}>
            Cancel
          </Button>
          <Button
            data-testid="fee-confirm"
            onClick={() => answer(true)}
            disabled={pending !== null && overCap(pending.preview)}
          >
            Continue to sign
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
