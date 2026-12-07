import { sha256Hex } from "@/lib/stellar/hash";

/*
 * Checking a stored snapshot against the chain (WP-4.8, DOQ-74).
 *
 * Doqtri stores the text of each anchored version (document_snapshots), but
 * a stored copy proves nothing by itself: the table is Doqtri's, and the
 * row's own content_hash is only what the writer claimed. So a snapshot is
 * used only after its text is hashed here and the hash is the one the
 * ledger holds for that version: then it is exactly the text that was
 * anchored, whoever stored it. Anything else is a mismatch and is never
 * used. Runs in the browser for public views (Web Crypto) and on the
 * server for the owner's and the headings-only views.
 */

/** A stored version's text, as document_snapshots holds it. */
export type StoredSnapshot = {
  version: number;
  markdown: string;
  source: "anchor" | "backfill";
};

export type SnapshotCheck =
  | { state: "verified"; hash: string }
  | { state: "mismatch"; hash: string; reason: string };

const HEX64 = /^[0-9a-f]{64}$/;

/**
 * Hashes `markdown` (UTF-8, no BOM, as the anchor did) and compares it with
 * the ledger's hash for that version. A malformed or missing chain hash is a
 * mismatch: with nothing to compare to, nothing is verified.
 */
export async function checkSnapshotText(markdown: string, chainHash: string | null | undefined): Promise<SnapshotCheck> {
  const hash = await sha256Hex(markdown);
  const expected = (chainHash ?? "").toLowerCase();
  if (!HEX64.test(expected)) {
    return { state: "mismatch", hash, reason: "no anchored hash to compare it with" };
  }
  if (hash !== expected) {
    return { state: "mismatch", hash, reason: "its SHA-256 is not the hash anchored for this version" };
  }
  return { state: "verified", hash };
}

/** The text, only if it verified: callers never see a mismatched snapshot's text. */
export async function verifiedText(markdown: string, chainHash: string | null | undefined): Promise<string | null> {
  return (await checkSnapshotText(markdown, chainHash)).state === "verified" ? markdown : null;
}

/** "verified against chain" or "mismatch", as the pages say it. */
export function checkLabel(check: Pick<SnapshotCheck, "state">): string {
  return check.state === "verified" ? "verified against chain" : "mismatch";
}
