"use client";

import { useEffect, useRef, useState } from "react";
import { CheckIcon, PencilIcon, RotateCcwIcon, Trash2Icon } from "lucide-react";
import { toast } from "sonner";
import { Button, IconButton } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { StatusTag } from "@/components/ui/status-tag";
import { CommentComposer } from "@/components/vault/comment-composer";
import type { NoteComments } from "@/hooks/use-comments";
import { deleteComment, editComment, markMentionsRead, replyTo, setThreadResolved } from "@/lib/comments/client";
import { bodyParts, decodeMentions } from "@/lib/comments/mentions";
import { authorName, threadPlace, timeAgo, type CommentThread, type NoteComment } from "@/lib/comments/threads";
import { cn } from "@/lib/utils";
import { roleAtLeast } from "@/lib/workspace-roles";
import { writeFailureMessage } from "@/lib/write-outcome";

export const threadDomId = (threadId: string) => `comment-thread-${threadId}`;

/** A comment's text, with the people it mentions standing out. */
export function CommentBody({ body, handles, me }: { body: string; handles: ReadonlyMap<string, string>; me: string | null }) {
  return (
    <p className="text-foreground/90 text-sm leading-relaxed break-words whitespace-pre-wrap">
      {bodyParts(body, handles).map((part, i) =>
        "text" in part ? (
          part.text
        ) : (
          <span key={i} className={cn("rounded px-0.5 font-medium", part.userId === me ? "bg-primary text-primary-foreground" : "bg-glass-strong text-foreground")}>
            @{part.name}
          </span>
        ),
      )}
    </p>
  );
}

/** One conversation: what it is about, what was said, and a reply. */
export function CommentThreadCard({ thread, notes, highlighted }: { thread: CommentThread; notes: NoteComments; highlighted: boolean }) {
  const { docId, people, handles, me, role, unread, reload } = notes;
  const [replying, setReplying] = useState(false);
  const [busy, setBusy] = useState(false);
  const card = useRef<HTMLLIElement | null>(null);
  const resolved = thread.resolvedAt !== null;
  const mayResolve = roleAtLeast(role, "editor") || thread.startedBy === me;
  const mentionsMe = thread.comments.some((c) => unread.has(c.id));

  // Seen is read: once a thread that mentions the user is on screen.
  useEffect(() => {
    if (!mentionsMe || !card.current) return;
    const seen = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      seen.disconnect();
      void markMentionsRead(thread.id).catch(() => {});
    });
    seen.observe(card.current);
    return () => seen.disconnect();
  }, [mentionsMe, thread.id]);

  useEffect(() => {
    if (highlighted) card.current?.scrollIntoView({ block: "center" });
  }, [highlighted]);

  async function toggleResolved() {
    setBusy(true);
    try {
      await setThreadResolved(thread.id, !resolved);
      await reload();
    } catch (error) {
      toast.error(writeFailureMessage(error, "The thread could not be changed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li
      ref={card}
      id={threadDomId(thread.id)}
      data-testid="comment-thread"
      className={cn("glass grid min-w-0 gap-2 rounded-xl px-2.5 py-2", highlighted && "ring-ring ring-2")}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-muted-foreground min-w-0 truncate text-xs" title={threadPlace(thread)}>
          {threadPlace(thread)}
        </span>
        <span className="flex shrink-0 items-center gap-1">
          {thread.detached ? (
            <StatusTag tone="warning" title="This heading was deleted from the note, or more than one reads like it now">
              heading gone
            </StatusTag>
          ) : null}
          {mayResolve ? (
            <IconButton size="icon-xs" loading={busy} aria-label={resolved ? "Reopen thread" : "Resolve thread"} title={resolved ? "Reopen" : "Resolve"} onClick={() => void toggleResolved()}>
              {resolved ? <RotateCcwIcon /> : <CheckIcon />}
            </IconButton>
          ) : null}
        </span>
      </div>
      <ul className="grid gap-2.5">
        {thread.comments.map((comment) => (
          <CommentItem key={comment.id} comment={comment} notes={notes} />
        ))}
      </ul>
      {replying ? (
        <CommentComposer
          people={people}
          handles={handles}
          label="Reply"
          submitLabel="Reply"
          autoFocus
          onCancel={() => setReplying(false)}
          onSubmit={async (body) => {
            await replyTo(docId, thread.id, body);
            setReplying(false);
            await reload();
          }}
        />
      ) : (
        <Button type="button" size="xs" variant="ghost" className="justify-self-start" onClick={() => setReplying(true)}>
          {resolved ? "Reply and reopen" : "Reply"}
        </Button>
      )}
    </li>
  );
}

function CommentItem({ comment, notes }: { comment: NoteComment; notes: NoteComments }) {
  const { people, handles, me, role, reload } = notes;
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const mine = me !== null && comment.authorId === me;

  async function remove() {
    try {
      await deleteComment(comment.id);
      await reload();
    } catch (error) {
      toast.error(writeFailureMessage(error, "The comment could not be deleted"));
    }
  }

  return (
    <li className="grid min-w-0 gap-0.5" data-testid="comment">
      <div className="flex items-center gap-1.5 text-xs">
        <span className="text-foreground min-w-0 truncate font-medium">{authorName(comment.authorId, handles)}</span>
        <time className="text-label shrink-0" dateTime={comment.createdAt} title={new Date(comment.createdAt).toLocaleString()}>
          {timeAgo(comment.createdAt)}
          {comment.editedAt ? " · edited" : ""}
        </time>
        {!editing ? (
          <span className="ml-auto flex shrink-0">
            {mine ? (
              <IconButton size="icon-xs" aria-label="Edit comment" onClick={() => setEditing(true)}>
                <PencilIcon />
              </IconButton>
            ) : null}
            {mine || roleAtLeast(role, "admin") ? (
              <IconButton size="icon-xs" aria-label="Delete comment" onClick={() => setConfirming(true)}>
                <Trash2Icon />
              </IconButton>
            ) : null}
          </span>
        ) : null}
      </div>
      {editing ? (
        <CommentComposer
          people={people}
          handles={handles}
          label="Edit comment"
          submitLabel="Save"
          initial={decodeMentions(comment.body, handles)}
          autoFocus
          onCancel={() => setEditing(false)}
          onSubmit={async (body) => {
            await editComment(comment.id, body);
            setEditing(false);
            await reload();
          }}
        />
      ) : (
        <CommentBody body={comment.body} handles={handles} me={me} />
      )}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Delete this comment?"
        description="It goes for everyone in the workspace, and can't be brought back."
        confirmLabel="Delete"
        destructive
        onConfirm={() => void remove()}
      />
    </li>
  );
}
