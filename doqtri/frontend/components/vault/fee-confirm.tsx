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
 * the same way, or for free when they go through payAndRelay/signAndRelay.
 * FeeSummary is the copy on its own, for an inline step.
 */

/** The preview's words: what the user is told before signing. */
export function FeeSummary({ preview }: { preview: FeePreview }) {
  const estimate = formatFeeXlm(preview.estimatedTotal);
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
      <p className="text-foreground">
        <span data-testid="fee-estimate">Estimated fee ≈ {estimate} XLM</span>
        {" · "}
        <span data-testid="fee-max">up to {formatFeeXlm(preview.maxAuthorized)} XLM authorised</span>
        {" · "}
        the network may charge less; this is an estimate
      </p>
      <p className="text-muted-foreground text-xs leading-relaxed">
        Resource fee {formatFeeXlm(preview.resourceFeeStroops)} XLM + inclusion fee{" "}
        {formatFeeXlm(preview.inclusionFeeStroops)} XLM. The estimate isn&apos;t a cap: the fee can come out
        higher, but never above what you authorise.
      </p>
    </div>
  );
}

type Pending = { preview: FeePreview; resolve: (ok: boolean) => void };

/** Registers itself as the fee confirmer while mounted and shows each preview in a dialog. */
export function FeeConfirmHost() {
  const [pending, setPending] = useState<Pending | null>(null);
  const current = useRef<Pending | null>(null);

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
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CoinsIcon className="size-4" strokeWidth={1.75} aria-hidden />
            Network fee
          </DialogTitle>
          <DialogDescription render={<div />}>{pending ? <FeeSummary preview={pending.preview} /> : null}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" data-testid="fee-cancel" onClick={() => answer(false)}>
            Cancel
          </Button>
          <Button data-testid="fee-confirm" onClick={() => answer(true)} autoFocus>
            Continue to sign
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
