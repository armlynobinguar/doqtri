"use client";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import Link from "next/link";
import { DownloadIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import type { VaultExportAction } from "@/components/vault/use-vault-export";
import { shortenAddress } from "@/lib/wallet";
import type { VaultIdentity } from "@/lib/types";

export function SettingsDialog({
  identity,
  noteCount,
  workspaceName,
  vaultExport,
  open,
  onOpenChange,
}: {
  identity: VaultIdentity;
  noteCount: number;
  /** The workspace on screen: the one the note count and the export are for. */
  workspaceName: string;
  vaultExport: VaultExportAction;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const wallet = identity.kind === "wallet";
  const full = wallet ? identity.address : identity.email;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[420px]">
        <DialogHeader>
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription className="text-muted-foreground">
            {wallet
              ? "This vault is private to your connected wallet."
              : "This vault is private to your email account."}
          </DialogDescription>
        </DialogHeader>

        <dl className="flex flex-col gap-2 text-base">
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">{wallet ? "Wallet" : "Email"}</dt>
            <dd className={wallet ? "truncate font-mono" : "truncate"} title={full}>
              {wallet ? shortenAddress(full) : full}
            </dd>
          </div>
          <Separator />
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">Notes</dt>
            <dd className="tabular-nums">{noteCount}</dd>
          </div>
          <Separator />
          <div className="flex items-center justify-between gap-4">
            <dt className="text-muted-foreground min-w-0">
              Export
              <span className="block text-sm">Every note in {workspaceName}, as markdown files in a zip.</span>
            </dt>
            <dd className="shrink-0">
              <Button
                type="button"
                size="sm"
                variant="outline"
                loading={vaultExport.exporting}
                disabled={noteCount === 0}
                onClick={vaultExport.exportNotes}
              >
                <DownloadIcon />
                Export notes
              </Button>
            </dd>
          </div>
          <Separator />
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">Theme, text size &amp; motion</dt>
            <dd>
              <Link href="/vault/profile?tab=preferences" className="underline-offset-2 hover:underline" onClick={() => onOpenChange(false)}>
                Profile → Preferences
              </Link>
            </dd>
          </div>
        </dl>

        <p className="text-muted-foreground text-sm">
          {wallet
            ? "Balance, reconnect and Log out are in the account menu: the profile button at the bottom of the left bar."
            : "Log out is in the account menu: the profile button at the bottom of the left bar."}
        </p>
      </DialogContent>
    </Dialog>
  );
}
