import { FORMER_USER } from "@/lib/former-user";
import { FORMER_MEMBER } from "@/lib/comments/mentions";

/** Comment threads as the panel shows them (WP-1.7). Pure and browser-safe. */

export type NoteComment = { id: string; authorId: string | null; body: string; createdAt: string; editedAt: string | null };

export type CommentThread = {
  id: string;
  nodeId: string;
  nodeLabel: string;
  /** Its heading is gone from the note, or can't be told apart any more. */
  detached: boolean;
  startedBy: string | null;
  createdAt: string;
  resolvedAt: string | null;
  /** Oldest first, never empty. */
  comments: NoteComment[];
};

/** What the client selects from comment_threads. */
export const THREAD_COLUMNS =
  "id, node_id, node_label, detached, created_by, created_at, resolved_at, note_comments(id, author_id, body, created_at, edited_at)";

type ThreadRow = {
  id: string;
  node_id: string;
  node_label: string;
  detached: boolean;
  created_by: string | null;
  created_at: string;
  resolved_at: string | null;
  note_comments: { id: string; author_id: string | null; body: string; created_at: string; edited_at: string | null }[];
};

const lastAt = (thread: CommentThread) => Date.parse(thread.comments.at(-1)!.createdAt);

/** Threads from their rows, the one with the latest comment first. */
export function threadsFromRows(rows: readonly unknown[]): CommentThread[] {
  return (rows as ThreadRow[])
    .filter((row) => row.note_comments.length > 0)
    .map((row) => ({
      id: row.id,
      nodeId: row.node_id,
      nodeLabel: row.node_label,
      detached: row.detached,
      startedBy: row.created_by,
      createdAt: row.created_at,
      resolvedAt: row.resolved_at,
      comments: row.note_comments
        .map((c) => ({ id: c.id, authorId: c.author_id, body: c.body, createdAt: c.created_at, editedAt: c.edited_at }))
        .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id.localeCompare(b.id)),
    }))
    .sort((a, b) => lastAt(b) - lastAt(a));
}

/** Open threads per node still in the note; `root` is the note itself. */
export function openThreadCounts(threads: readonly CommentThread[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const t of threads) if (!t.resolvedAt && !t.detached) counts.set(t.nodeId, (counts.get(t.nodeId) ?? 0) + 1);
  return counts;
}

/** What a thread is about. */
export function threadPlace(thread: Pick<CommentThread, "nodeId" | "nodeLabel">): string {
  return thread.nodeId === "root" ? "Whole note" : thread.nodeLabel || "Heading";
}

/** Who wrote something: a member's handle, or what they are now. */
export function authorName(authorId: string | null, handles: ReadonlyMap<string, string>): string {
  if (authorId === null) return FORMER_USER;
  return handles.get(authorId) ?? FORMER_MEMBER[0].toUpperCase() + FORMER_MEMBER.slice(1);
}

/** "just now", "5m ago", "3h ago", "2d ago", then the date. */
export function timeAgo(iso: string, now = Date.now()): string {
  const minutes = Math.floor((now - Date.parse(iso)) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h ago`;
  if (minutes < 7 * 24 * 60) return `${Math.floor(minutes / (24 * 60))}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}
