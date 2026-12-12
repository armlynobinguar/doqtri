"use client";

import { useState } from "react";
import { Loader2Icon, SparklesIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/**
 * v1 regenerate is a full overwrite, so the dialog says so. The success
 * toast offers Undo, which puts the previous text back (DocWorkspace).
 */
export function RegenerateDialog({
  open,
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);

  async function confirm() {
    setBusy(true);
    try {
      await onConfirm();
      onOpenChange(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <SparklesIcon className="text-accent size-4" strokeWidth={1.5} />
            Regenerate this note
          </DialogTitle>
          <DialogDescription className="text-muted-foreground leading-relaxed">
            AI will rewrite the heading structure and add{" "}
            <code className="text-foreground font-mono text-[12px]">
              [[wikilinks]]
            </code>{" "}
            to your other notes.{" "}
            <strong className="text-foreground font-medium">
              This replaces your current version.
            </strong>{" "}
            To get it back, choose Undo in the message that shows when it&apos;s done.
          </DialogDescription>
        </DialogHeader>

        <DialogFooter>
          <Button
            variant="ghost"
            onClick={() => onOpenChange(false)}
            disabled={busy}
          >
            Cancel
          </Button>
          <Button
            onClick={confirm}
            disabled={busy}
          >
            {busy ? (
              <>
                <Loader2Icon className="animate-spin" />
                Regenerating…
              </>
            ) : (
              "Replace my version"
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
