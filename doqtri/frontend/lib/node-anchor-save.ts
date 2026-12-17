import type { SupabaseClient } from "@supabase/supabase-js";
import { anchorChanges, type NodeAnchorRow } from "@/lib/node-anchors";
import { headingsOf } from "@/lib/node-remap";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

/**
 * Moving comment threads, owners and due dates with their headings on every
 * save (WP-1.7, as R-03 does for links; server-only). Called by the routes that save through
 * save_document(), around the save: the text it replaces settles what labels
 * alone cannot, and is gone afterwards.
 *
 * Most notes have nothing attached, so the note's text is read only when
 * something is. Nothing here can fail a save: whatever goes wrong is logged,
 * and the next save works it out again.
 */

/** What can be attached to a heading, and the function that moves it. */
const ATTACHED = [
  { table: "comment_threads", remap: "remap_comment_threads" },
  { table: "node_plans", remap: "remap_node_plans" },
] as const;

export type AnchorsBeforeSave = {
  title: string;
  markdown: string;
  version: number;
  rows: { remap: string; rows: NodeAnchorRow[] }[];
};

/** What is attached to the note's headings, with its text. Null when nothing is. */
export async function anchorsBeforeSave(supabase: SupabaseClient, docId: string): Promise<AnchorsBeforeSave | null> {
  try {
    const rows = await Promise.all(
      ATTACHED.map(async ({ table, remap }) => {
        const { data, error } = await supabase
          .from(table)
          .select("id, node_id, node_label, detached")
          .eq("document_id", docId)
          .neq("node_id", "root");
        // One that can't be read doesn't keep the others from moving.
        if (error) console.warn(`[node-anchors] ${table} not read for ${docId}: ${error.message}`);
        return { remap, rows: (data ?? []) as NodeAnchorRow[] };
      }),
    );
    if (rows.every((r) => r.rows.length === 0)) return null;
    const { data, error } = await supabase.from("documents").select("title, markdown, version").eq("id", docId).maybeSingle();
    if (error || !data) return null;
    return { title: String(data.title), markdown: String(data.markdown), version: Number(data.version), rows };
  } catch (error) {
    console.warn(`[node-anchors] not read for ${docId}: ${(error as Error).message}`);
    return null;
  }
}

export async function anchorsAfterSave(params: {
  docId: string;
  before: AnchorsBeforeSave | null;
  /** The version the save was based on, and the one it produced. */
  baseVersion: number;
  savedVersion: number;
  markdown: string;
}): Promise<void> {
  const { docId, before, baseVersion, savedVersion, markdown } = params;
  if (!before || savedVersion === baseVersion) return;
  try {
    const after = headingsOf(before.title, markdown);
    // The old text counts only if it is the very version this save replaced.
    const previous = before.version === baseVersion ? headingsOf(before.title, before.markdown) : null;
    const admin = createSupabaseAdminClient();
    for (const { remap, rows } of before.rows) {
      const changes = anchorChanges(rows, after, previous);
      if (changes.length === 0) continue;
      const { error } = await admin.rpc(remap, { p_document_id: docId, p_version: savedVersion, p_changes: changes });
      if (error) console.warn(`[node-anchors] ${remap} failed for ${docId}: ${error.message}`);
    }
  } catch (error) {
    console.warn(`[node-anchors] not moved for ${docId}: ${(error as Error).message}`);
  }
}
