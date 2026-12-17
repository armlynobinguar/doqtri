"use client";

import { ArrowUpFromLineIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { exportBundleFilename, type ExportBundle } from "@/lib/stellar/export-bundle";

/**
 * Downloads the current version's export bundle (DOQ-64), which a reviewer
 * checks without this site: `npx @usedoqtri/stellar-verify bundle <file>`.
 */
export function ExportBundleButton({ bundle }: { bundle: ExportBundle }) {
  function download() {
    const json = JSON.stringify({ ...bundle, exported_at: new Date().toISOString() }, null, 2) + "\n";
    const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = exportBundleFilename(bundle);
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        size="sm"
        variant="outline"
        data-testid="export-bundle"
        title="Download this version's record, to check with @usedoqtri/stellar-verify"
        onClick={download}
      >
        <ArrowUpFromLineIcon />
        Export bundle
      </Button>
      <span className="text-muted-foreground text-sm">
        Check it without this site:{" "}
        <code className="font-mono">npx @usedoqtri/stellar-verify bundle {exportBundleFilename(bundle)}</code>
      </span>
    </div>
  );
}
