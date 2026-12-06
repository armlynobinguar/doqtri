import type { SupabaseClient } from "@supabase/supabase-js";
import { UUID } from "@/lib/audit/public-headings";
import type { PlanNode } from "@/lib/plan-diff/diff";
import { headingNodesOf } from "@/lib/plan-diff/snapshot";
import { checkSnapshotText } from "@/lib/snapshots/check";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

/*
 * What a public page may get from a note's stored versions (WP-4.8, DOQ-74),
 * under DOQ-72's privacy rule (lib/audit/public-headings.ts):
 *
 *   - The workspace published the text of anchored versions
 *     (publish_snapshots): the text itself, so the visitor's browser hashes
 *     it and compares it with the ledger (kind "text"). Nothing is vouched
 *     for by Doqtri.
 *   - It published headings only (publish_headings): the text never leaves
 *     the server. The server hashes it, compares it with the ledger, and
 *     sends only the headings of a version that verified; a mismatch is
 *     reported as such, with nothing from it (kind "headings").
 *   - Neither: nothing, not even whether a snapshot exists.
 *
 * The root's label is the caller's: the title is not part of the anchored
 * text, so no version's hash covers it, and it is shown only where DOQ-72
 * already shows it.
 */

export type PublicSnapshot =
  | { version: number; kind: "text"; markdown: string; source: "anchor" | "backfill" }
  | { version: number; kind: "headings"; check: "verified"; nodes: PlanNode[]; source: "anchor" | "backfill" }
  | { version: number; kind: "headings"; check: "mismatch"; source: "anchor" | "backfill" };

type Flags = { publishHeadings: boolean; publishSnapshots: boolean };

/** The note's two publish flags; null when it has no row or can't be read. */
async function readFlags(admin: SupabaseClient, docId: string): Promise<Flags | null> {
  const { data, error } = await admin
    .from("documents")
    .select("publish_headings, publish_snapshots")
    .eq("id", docId)
    .maybeSingle();
  // An error includes a database without the DOQ-74 migration (no
  // publish_snapshots column): it has no snapshots either.
  if (error || !data) return null;
  return { publishHeadings: Boolean(data.publish_headings), publishSnapshots: Boolean(data.publish_snapshots) };
}

/**
 * The public form of `docId`'s stored snapshots for `versions` (each with
 * the hash the ledger holds for it), by version. Empty when the note
 * publishes neither, has none stored, or anything can't be read.
 */
export async function loadPublicSnapshots(
  docId: string,
  versions: readonly { version: number; contentHash: string }[],
  /** The root's label: the title the page may already show (DOQ-72's rule), else "". */
  rootLabel: string,
  admin: SupabaseClient = createSupabaseAdminClient(),
): Promise<Map<number, PublicSnapshot>> {
  const none = new Map<number, PublicSnapshot>();
  if (!UUID.test(docId) || versions.length === 0) return none;
  const flags = await readFlags(admin, docId);
  if (!flags || (!flags.publishHeadings && !flags.publishSnapshots)) return none;

  const { data, error } = await admin
    .from("document_snapshots")
    .select("version, markdown, source")
    .eq("document_id", docId)
    .in(
      "version",
      versions.map((v) => v.version),
    );
  if (error || !data) return none;

  const chainHash = new Map(versions.map((v) => [v.version, v.contentHash]));
  const snapshots = new Map<number, PublicSnapshot>();
  for (const row of data) {
    const version = Number(row.version);
    const markdown = String(row.markdown ?? "");
    const source = row.source === "backfill" ? "backfill" : "anchor";
    if (flags.publishSnapshots) {
      snapshots.set(version, { version, kind: "text", markdown, source });
      continue;
    }
    const check = await checkSnapshotText(markdown, chainHash.get(version));
    snapshots.set(
      version,
      check.state === "verified"
        ? { version, kind: "headings", check: "verified", nodes: headingNodesOf(rootLabel, markdown), source }
        : { version, kind: "headings", check: "mismatch", source },
    );
  }
  return snapshots;
}
