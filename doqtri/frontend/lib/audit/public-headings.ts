import { buildMindmap, type MindmapNode } from "@/lib/mindmap";
import { sha256Hex } from "@/lib/stellar/hash";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

/*
 * What a public page may say about a note's headings and title.
 *
 * A note's text is private. Its headings (and its title, the mindmap's root)
 * are shown publicly only when the owner opted in (`publish_headings`) and
 * the private note is byte-identical to what is anchored: node ids are
 * positional (`h0`, `h1`, ...), so labels from a different draft could be
 * attached to the wrong node. The audit page, the badge, the embed card and
 * oEmbed all go through here, so none of them can show more than the audit
 * page does.
 */

/** App notes use Supabase UUIDs; only they have a row to publish headings from. */
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The note's mindmap (root = title), only when the owner opted in and the
 * private note still hashes to `anchoredHash`; null otherwise. Throws only
 * when the service-role client cannot be made.
 */
export async function loadPublicMindmap(docId: string, anchoredHash: string): Promise<MindmapNode | null> {
  if (!UUID.test(docId)) return null;
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("documents")
    .select("title, markdown, publish_headings")
    .eq("id", docId)
    .maybeSingle();
  if (error || !data?.publish_headings) return null;

  const markdown = String(data.markdown ?? "");
  if ((await sha256Hex(markdown)) !== anchoredHash) return null;
  return buildMindmap(String(data.title ?? ""), markdown);
}

/** Node id -> label for every node of a mindmap, the root (the title) included. */
export function labelsOf(tree: MindmapNode): Map<string, string> {
  const labels = new Map<string, string>();
  const walk = (node: MindmapNode) => {
    labels.set(node.id, node.label);
    node.children.forEach(walk);
  };
  walk(tree);
  return labels;
}

/** Node id -> heading label, under the same rules as loadPublicMindmap. */
export async function loadPublicHeadings(docId: string, anchoredHash: string): Promise<Map<string, string> | null> {
  const tree = await loadPublicMindmap(docId, anchoredHash);
  return tree ? labelsOf(tree) : null;
}
