import type { SupabaseClient } from "@supabase/supabase-js";
import { handlesOf } from "@/lib/comments/mentions";

/** The mentions inbox (WP-1.7): where the signed-in user was mentioned, newest first. */

export type Mention = {
  commentId: string;
  threadId: string;
  docId: string;
  docTitle: string;
  workspaceId: string;
  nodeId: string;
  nodeLabel: string;
  body: string;
  authorId: string | null;
  /** The handles of whoever the comment names, its author included, while they are members. */
  handles: [userId: string, handle: string][];
  createdAt: string;
  unread: boolean;
  resolved: boolean;
};

type Row = {
  comment_id: string;
  thread_id: string;
  document_id: string;
  document_title: string;
  workspace_id: string;
  node_id: string;
  node_label: string;
  body: string;
  author_id: string | null;
  people: Record<string, string | null>;
  created_at: string;
  read_at: string | null;
  resolved: boolean;
};

/** Null when they couldn't be read. */
export async function loadMentions(supabase: SupabaseClient): Promise<Mention[] | null> {
  const { data, error } = await supabase.rpc("my_mentions", { p_limit: 50 });
  if (error) {
    console.error(`[comments] mentions not read: ${error.message}`);
    return null;
  }
  return ((data ?? []) as Row[]).map((r) => ({
    commentId: r.comment_id,
    threadId: r.thread_id,
    docId: r.document_id,
    docTitle: r.document_title,
    workspaceId: r.workspace_id,
    nodeId: r.node_id,
    nodeLabel: r.node_label,
    body: r.body,
    authorId: r.author_id,
    handles: [...handlesOf(Object.entries(r.people).map(([userId, label]) => ({ userId, label })))],
    createdAt: r.created_at,
    unread: r.read_at === null,
    resolved: r.resolved,
  }));
}
