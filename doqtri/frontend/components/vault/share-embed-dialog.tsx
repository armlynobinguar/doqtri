"use client";

import { useState } from "react";
import { Share2Icon } from "lucide-react";
import { ShareEmbed } from "@/components/audit/share-embed";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SITE_URL } from "@/lib/site-url";

/**
 * The ship panel's "Share / Embed" (WP-4.8, DOQ-72): the audit page's
 * snippets and preview in a dialog, for an anchored note. What it shares is
 * public already; the title shows only if "Show headings on public page" is
 * on and the note is unchanged since it was anchored.
 */
export function ShareEmbedButton({ docId }: { docId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="h-7 w-full px-2 text-[11px] max-lg:h-10 max-lg:text-[13px]"
        data-testid="share-embed-open"
        onClick={() => setOpen(true)}
      >
        <Share2Icon />
        Share / Embed
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[540px]" data-testid="share-embed-dialog">
          <DialogHeader>
            <DialogTitle>Share / Embed</DialogTitle>
            <DialogDescription>
              A badge for a README, or a card for a site or Notion page. Both read the ledger and show what the
              public audit page shows.
            </DialogDescription>
          </DialogHeader>
          {open ? <ShareEmbed docId={docId} origin={SITE_URL} compact /> : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
