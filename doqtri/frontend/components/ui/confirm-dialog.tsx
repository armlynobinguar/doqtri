"use client";

import { useRef, type ReactNode } from "react";
import { AlertDialog } from "@base-ui/react/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/**
 * A yes or no step before an action that cannot be taken back or that makes
 * something public. Confirm closes the dialog and runs the action, which
 * reports its own outcome. Cancel takes focus, so Enter never confirms by
 * default. An alert dialog (role="alertdialog"): a click outside does not
 * dismiss it. Its parts are the Dialog parts, so the house DialogContent fits.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  onConfirm,
  destructive = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  destructive?: boolean;
}) {
  const cancel = useRef<HTMLButtonElement | null>(null);
  return (
    <AlertDialog.Root open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[440px]" initialFocus={cancel} data-testid="confirm-dialog">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="leading-relaxed">{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button ref={cancel} variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            data-testid="confirm-dialog-confirm"
            className={destructive ? "bg-destructive hover:bg-destructive/90 text-white" : undefined}
            onClick={() => {
              // A second click during the exit animation must not run it twice.
              if (!open) return;
              onOpenChange(false);
              onConfirm();
            }}
          >
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </AlertDialog.Root>
  );
}
