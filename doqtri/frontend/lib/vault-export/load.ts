import type { SupabaseClient } from "@supabase/supabase-js";
import type { ExportNote } from "@/lib/vault-export/manifest";

/** Notes read per request. Below the API's row cap, which cuts longer answers off without an error. */
const PAGE = 200;

/**
 * Every note of one workspace, by title. Read in pages that each start after
 * the last id seen, until one comes back empty: a single select would stop
 * at the API's row cap and an export would silently miss notes, and offsets
 * would skip one when a note is deleted midway.
 *
 * Pass a session-bound client: RLS is what limits this to notes the caller
 * may read.
 */
export async function loadExportNotes(supabase: SupabaseClient, workspaceId: string): Promise<ExportNote[]> {
  const notes: ExportNote[] = [];
  for (;;) {
    let query = supabase
      .from("documents")
      .select("id, title, markdown, created_at, updated_at")
      .eq("workspace_id", workspaceId);
    const last = notes.at(-1);
    if (last) query = query.gt("id", last.id);
    const { data, error } = await query.order("id", { ascending: true }).limit(PAGE);
    if (error) throw new Error(`Failed to load notes to export: ${error.message}`);
    if (!data?.length) break;
    notes.push(...(data as ExportNote[]));
  }
  return notes.sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
}
