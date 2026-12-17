import type { Person } from "@/lib/comments/mentions";
import { THREAD_COLUMNS, threadsFromRows, type CommentThread } from "@/lib/comments/threads";
import { NETWORK } from "@/lib/stellar/smart-wallet-config";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { supabaseWriteError, WRITE_TIMEOUT_MS } from "@/lib/write-outcome";

/**
 * Reading and writing comments from the browser (WP-1.7). Reads go through
 * RLS; every write is one of the database's comment functions, which check
 * the caller themselves (backend migration 20261217100000).
 */

/** Sent on `window` when the caller's unread mentions may have changed. */
export const MENTIONS_CHANGED = "doqtri:mentions-changed";

export type LoadedComments = {
  threads: CommentThread[];
  people: Person[];
  /** The signed-in user. */
  me: string | null;
  /** Comments that mention them and that they haven't read. */
  unread: Set<string>;
};

export async function loadComments(docId: string, workspaceId: string): Promise<LoadedComments> {
  const supabase = createSupabaseBrowserClient();
  const [threads, roster, mentions, session] = await Promise.all([
    supabase.from("comment_threads").select(THREAD_COLUMNS).eq("document_id", docId),
    supabase.rpc("workspace_roster", { p_workspace_id: workspaceId, p_network: NETWORK }),
    supabase.from("comment_mentions").select("comment_id").is("read_at", null),
    supabase.auth.getSession(),
  ]);
  const failed = [threads, roster, mentions].find((r) => r.error);
  if (failed?.error) throw new Error(failed.error.message);
  return {
    threads: threadsFromRows(threads.data ?? []),
    people: ((roster.data ?? []) as { user_id: string; label: string | null }[]).map((r) => ({ userId: r.user_id, label: r.label })),
    me: session.data.session?.user.id ?? null,
    unread: new Set((mentions.data ?? []).map((m) => m.comment_id as string)),
  };
}

async function call(fn: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error, status } = await createSupabaseBrowserClient().rpc(fn, args).abortSignal(AbortSignal.timeout(WRITE_TIMEOUT_MS));
  if (error) throw supabaseWriteError(error, status);
  return data;
}

/** Where a new thread goes: a heading, or the note itself (`root`). */
export type CommentPlace = { nodeId: string; label: string };

/** Starts a thread; returns its id. */
export async function startThread(docId: string, place: CommentPlace, body: string): Promise<string> {
  const rows = (await call("add_comment", { p_document_id: docId, p_body: body, p_node_id: place.nodeId, p_node_label: place.label.slice(0, 1000) })) as { thread_id: string }[];
  return rows[0].thread_id;
}

export const replyTo = (docId: string, threadId: string, body: string) => call("add_comment", { p_document_id: docId, p_body: body, p_thread_id: threadId });
export const editComment = (commentId: string, body: string) => call("edit_comment", { p_comment_id: commentId, p_body: body });
export const deleteComment = (commentId: string) => call("delete_comment", { p_comment_id: commentId });
export const setThreadResolved = (threadId: string, resolved: boolean) => call("set_thread_resolved", { p_thread_id: threadId, p_resolved: resolved });

/** Marks the caller's mentions read, in one thread or everywhere. */
export async function markMentionsRead(threadId?: string): Promise<void> {
  await call("mark_mentions_read", { p_thread_id: threadId ?? null });
  window.dispatchEvent(new Event(MENTIONS_CHANGED));
}

export async function unreadMentions(): Promise<number> {
  return Number(await call("unread_mentions", {})) || 0;
}
